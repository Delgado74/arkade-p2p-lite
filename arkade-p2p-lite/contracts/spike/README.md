# Spike: escrow con árbitros conocidos (1-de-N)

Artefactos y scripts **experimentales**. No usar con fondos reales.
Solo mutinynet.

## Supuesto de producto

Los árbitros son **miembros conocidos de la comunidad** y sus pubkeys se
conocen de antemano. Por eso el escrow fija el panel en el constructor y
**basta la firma de uno** para resolver una disputa. No hay descubrimiento ni
rotación dentro de un escrow abierto: el panel se cambia **entre comercios**
(versionando la lista curada de la app). El esquema "Asset as Contract ID" queda
descartado para arbitraje; su sitio es un futuro oráculo de tasas.

## Diseño probado

- `complete` (firma del vendedor) y `cancel` (tras `timeoutAt`) se conservan.
- Una rama covenant por árbitro (`resolveAna`, `resolveBraulio`, `resolveCarmen`),
  todas con la misma decisión: **liberar al comprador**.
- Firma sobre un dominio distinto y atado al comercio:
  `sha256("arkade-p2p:resolve:<tradeId>")`, y el constructor guarda su doble hash.
- Las ramas de árbitro replican el reparto de excedente de `complete` (si el
  escrow está sobrefondado, el excedente va al vendedor).

## Matriz de compilación

`npm run compile:spike` compila `contracts/spike/*.ark` sin red.

| Variante | Archivo | Compila | Conclusión |
|---|---|---|---|
| 1-de-3 por ramas | `arbiter_escrow.ark` | sí | **Recomendada.** 6 funciones: `complete`, `cancel`, `unilateral`, 3 `resolve*`. |
| 1-de-5 por ramas | `arbiter_five.ark` | sí | El panel puede crecer; el coste es tamaño de script/dirección. |
| `pubkey[3]` + `signerIndex` | `arbiter_indexed.ark` | sí | Compila, pero el índice lo elige el gastador; menos auditable y con bounds por verificar. |
| `checkMultisig(..., 1)` con 1 firma | `arbiter_quorum.ark` | **no** | `checkMultisig operand has 1 elements, expected 3`. |
| `checkMultisig(..., 2)` con `signature[2]` | `arbiter_two_of_three.ark` | **no** | `expected 'signature[3]'`. |

Hallazgo clave: **`checkMultisig` exige que el array de firmas tenga tantos
elementos como claves**. Aunque acepte un `threshold`, no admite un array más
corto, así que un 1-de-3 "compacto" no es práctico. El panel se implementa con
**ramas separadas**, que además deja cada decisión auditable por clave.

Los avisos del compilador (`spending path with no transaction signature`) son
esperados: la autorización es la firma sobre el digest, y los outputs están
fijados por el propio contrato.

## Validación en red (mutinynet)

Ejecutada por el usuario el 2026-12-07 con claves desechables y 10.000 sats:

| Paso | Resultado |
|---|---|
| `address` | `tark1qqcpq7yq3e8hhsx6ml3fud93m7827qggaurtzu3zwsr4a0qs0gf840fs7g3yz88lyh0kcavxa4r3mlwmezxjv4sg9clcxy7rmzxfrhzgrre650` |
| `fund` | `5a7528cb9ecedc66df37d7bd3c89fb267715d053d726ab7565a2137009680126` |
| `resolve` (solo Braulio) | `e1ab51fbc3ed331c25beabb3d591b8cc02377ddf9366e8fd97fc13cc3af5317a` |

`programHash` del artefacto: `29690bf1f560a5a87f1b03aedbba3c8d16786fb4bc30f2a3fd5b14a361c37b66`.

Esto cierra la pregunta decisiva: **el emulador aceptó una rama `resolve*`
firmada por un único miembro del panel** y el covenant pagó al comprador.

### Cómo comprobarlo

Con el mismo entorno del run, `status` muestra el saldo del comprador, el del
vendedor y las salidas que quedan en el escrow:

```bash
npm run spike:arbiter -- status
```

Debe dar `escrowUtxos: []` y `buyerWalletBalance: "10000"`.

Resultado observado (2026-12-07): `escrowUtxos: []`, `sellerWalletBalance: "0"`,
`buyerWalletBalance: "10000"`. El covenant pagó exactamente al comprador y no
dejó saldo en el contrato.

## Validación del cancel

Ejecutada el 2026-12-07 sobre un escrow nuevo (`timeoutAt` ya vencido):

| Paso | Resultado |
|---|---|
| `address` | `tark1qqcpq7yq3e8hhsx6ml3fud93m7827qggaurtzu3zwsr4a0qs0gf844dja44whaa4d46r24q69u3sf0fnv5257e7w643exrpm6s2ld22d972j5f` |
| `send` (comprador → vendedor) | `d4f62b39ab316ec91477e1e7d6de09d566990017122a1aa23ce0824ec9d11056` |
| `fund` | `0d331225b41001fa8c8402ceb58326db2e574b7cb595ce60cd6e923b2fd8b7ed` |
| `cancel` | `3d84b31b6651de5773ff9b0f683741b17c53a9e4582737dc83548c03ba84066d` |

`status` final: `escrowUtxos: []`, `sellerWalletBalance: "10000"`,
`buyerWalletBalance: "0"`. El escrow se fondeó con el timeout ya vencido y el
operador lo aceptó; el vendedor recuperó sin firmar nada, como exige el
covenant (`checkTime(timeoutAt)` + salida a `partyAScript`).

## Runbook de cancel

`cancel` es la protección del vendedor y conserva la forma del escrow v0.1,
pero hay que revalidarla sobre el programa nuevo. `timeoutAt` y `tradeId` son
argumentos del constructor, así que **cambiar cualquiera cambia la dirección**:
hay que crear un escrow nuevo, no reutilizar el resuelto.

```bash
# 1. Entorno nuevo (claves distintas o las mismas; aquí lo importante es
#    timeout y tradeId nuevos).
export SPIKE_TRADE_ID="spike-cancel-$(date +%s)"
export SPIKE_TIMEOUT=$(( $(date +%s) - 600 ))   # ya vencido
export SPIKE_SATS=10000

# 2. Nueva dirección y saldo
npm run spike:arbiter -- address
npm run spike:arbiter -- balance

# 3. Recicla los 10.000 sats que el comprador recibió del resolve anterior
#    (o recarga la sellerAddress desde la app si prefieres):
SPIKE_FROM=buyer npm run spike:arbiter -- send
npm run spike:arbiter -- balance

# 4. Fondear y cancelar
npm run spike:arbiter -- fund
npm run spike:arbiter -- status     # el escrow debe tener 10.000
npm run spike:arbiter -- cancel
npm run spike:arbiter -- status     # escrow vacío, vendedor con ~10.000
```

Si el operador rechazara fondear un contrato ya vencido, usa la variante con
margen: `SPIKE_TIMEOUT=$(( $(date +%s) + 180 ))`, fondea rápido y espera a que
pase el minuto y medio antes de `cancel`.

`cancel` no lleva firma del vendedor: la condición es `checkTime(timeoutAt)` y
el destino está fijado a `partyAScript` por el propio contrato.

## Qué queda por validar en red

1. [x] Que el emulador acepta una rama `resolve*` firmada por **un solo** árbitro.
2. [x] Que la resolución paga al comprador y deja el escrow sin salidas.
3. [x] Que `cancel` devuelve al vendedor tras el timeout.
4. [ ] Tamaño real de la dirección con 3 y con 5 ramas frente al límite práctico.
5. [ ] Coste/tiempo de la transacción de resolución.

No hay carrera de decisiones que probar: **todas** las ramas liberan al
comprador, así que dos resoluciones válidas producen el mismo resultado y la
segunda no encuentra salida que gastar.


## Riesgos que el spike no resuelve

- **Liveness**: si ningún árbitro del panel responde, la disputa espera al
  `timeoutAt` y el vendedor recupera con `cancel`. En este modelo
  (vendedor-fondea) eso perjudica al comprador que ya pagó fiat.
- **Confianza del panel**: 1-de-N significa que un solo árbitro puede liberar.
  Se acepta por elección de panel conocido y reputación, no por criptografía.
- **Sin rotación intra-escrow**: una clave comprometida obliga a salir por
  `cancel` o `unilateral`.
- **`resolve` no está atado a la transacción** (es `checkSigFromStack`, no
  `checkSig`): el binding es al `tradeId` por el digest y a los outputs por el
  contrato, no al sighash.

## Limpieza

Estos artefactos y scripts son de spike. Antes de producción hay que decidir si
se integran como contrato v2 (con su `compile:escrow` y su meta propio) o se
eliminan, y actualizar `spec.md`/`research.md` con el delta.
