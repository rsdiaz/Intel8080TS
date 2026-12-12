# CPU visual — plan de implementación

## Estado: completado

Este plan está implementado y superado. Se conserva como documento histórico: describe el diseño original, no trabajo pendiente. Qué lo cumplió:

| Punto | PR | Qué entregó |
| ----- | -- | ----------- |
| PR 0 — Prototipo visual | #7 | Plan y prototipo `docs/mockups/cpu-visual.html`. |
| PR 1 — Paso observable | #8 | `CpuEvent`, `executeObservedStep` y `POST /api/step?visual=1`. |
| PR 2 — CPU visual + lección | #9 | Vista CPU visual y lección `CALL`/`RET` con `factorial.com`. |
| PR 3 — ALU y flags | #10 | Lección `ALU y flags` con `alu-flags.com`. |

Después del MVP llegaron la lección de E/S con `hello.com` (#14), la unificación visual del debugger con la piel ámbar (#12) y el arreglo de la traza del REPL (#13). El resto de «Después del MVP» (MOV, retos por estado final, ensamblador, replay general, multiusuario) sigue sin hacer.

## Objetivo

Añadir al debugger de Intel8080TS un modo que permita **predecir, ver y explicar** cómo una instrucción mueve datos. La CPU existente es la única fuente de verdad; el navegador explica su ejecución, no la reimplementa. Dirigido a quien está aprendiendo ensamblador y arquitectura, no a quien necesita un analizador eléctrico del 8080.

## MVP y experiencia

- Vista **CPU visual** dentro del debugger existente. Diagrama SVG esquemático: PC, SP, registros, RAM y pila (una ventana sobre la misma RAM, no otra memoria). La ALU y los flags tendrán su lección en el siguiente incremento.
- Lección guiada **¿Adónde vuelve RET?** con la ROM `factorial` existente. Botón para iniciar desde un estado conocido y reproducible, sin modificar la ROM ni depender de la RAM que dejó una sesión anterior. Explicar la predicción antes de ejecutar y permitir saltar al primer CALL/RET desde la lección mediante avance acotado y verificable.
- Controles: **Siguiente instrucción**, **Siguiente fase**, **Reproducir/Pausar**, selector de velocidad y **Reiniciar lección**. El modo fase recorre el relato de una instrucción, no avanza el reloj físico. Una vez capturada, no se ejecuta otra hasta terminar/saltar la animación. No hay rebobinado de CPU en el MVP.
- Diseño: código desensamblado + posición actual, diagrama central, panel de pila y narración textual. Distinguir con texto y flechas lectura/escritura y estado antes/después. En pantallas estrechas, apilar los paneles. Teclado, foco visible y reducción de movimiento; sin movimiento no se pierde información.

### Guion verificable (ROM cargada en 0x0100)

1. En `0x0107`: bytes `CD 11 01`. Pregunta: ¿se guarda 0x0107, 0x010A o 0x0111?
2. El primer CALL deja `PC=0x0111` y `SP=0xEFFE` (antes 0xF000). El resultado en RAM es `[0xEFFE]=0x0A` y `[0xEFFF]=0x01`: la dirección de retorno 0x010A en little-endian.
3. El primer RET, en `0x011A`, lee esos bytes, restaura `SP=0xF000` y vuelve a `0x010A`, donde está `DCR B`. Los bytes siguen en RAM: hacer pop no borra memoria.
4. Cierre: la lección distingue dirección de la llamada, destino y dirección de retorno. El programa completo deja `A=0x78` (120).

## Arquitectura propuesta

- **Core y bus (TypeScript):** capturar solo durante un paso visual. Un observador temporal registra en orden lecturas/escrituras de RAM efectuadas por la instrucción de CPU; colocar marcas semánticas (p. ej. lectura de opcode/operando y acceso de pila) donde la CPU conoce el propósito, sin otro decoder ni cálculos duplicados. Si basta con instrumentar helpers existentes, no introducir un observador global del bus. Excluir lecturas de desensamblado, trazas de terminal y consultas de memoria de la UI. Desconectar la captura en `finally`. No añadir trabajo de captura al camino masivo de `executeInstruction()`.
- **Contrato HTTP:** conservar el paso normal; añadir captura opt-in en `POST /api/step` (p. ej. `?visual=1`). Proponer `{ address, disassembly, ticks, state, visual: { before, events } }`: `state` es el estado posterior ya existente; `events` son acciones ordenadas y tipadas con dirección y byte cuando aplique. JSON numérico; hexadecimal en la UI. Capturar estado y eventos en la misma operación. Opcodes sin guion: mostrar resumen antes/después, no flechas inventadas. HALT y errores no generan un paso ficticio.
- **Frontend:** conservar HTML/CSS/JS nativos en `public/` y separar el reproductor del código del debugger. Trazas estructuradas → relato visual; no parsear stderr ni simular instrucciones en JS. La etiqueta **«reproducción del último paso»** diferencia las fases del estado real: el servidor completa la instrucción de forma atómica y el navegador revela los eventos capturados. Los ticks, si se muestran, son el coste de la instrucción, no la duración ni el número de fases.
- **Estado y portal:** el servidor actual comparte una instancia entre pestañas. Para MVP, documentar una sesión de trabajo a la vez; invalidar reproducciones al cargar/reiniciar/cambiar de modo, impedir peticiones simultáneas de paso desde la UI y resincronizar ante error o respuesta obsoleta. Revisar al integrar si hace falta una revisión de estado del servidor para detectar otra pestaña. Usar rutas relativas al mismo origen y validar en Control UI → Portals desde la LAN. No añadir exposición pública ni asumir aislamiento de usuarios.

## Entrega por PRs

1. **PR 0 — Prototipo visual.** Ver «Dirección visual»: el mockup en `public/`, estático, para aprobar estética antes de tocar la CPU.
2. **PR 1 — Paso observable.** Definir contrato; implementar captura opt-in para CALL/RET con tests unitarios/de API. Demostrar equivalencia entre paso normal y visual sobre la misma ROM. Sin cambios de interfaz.
3. **PR 2 — CPU visual + lección.** Diagrama, reproductor y guion completo con `factorial`. Guía de cinco minutos en README, QA visual y prueba en el portal. Este es el MVP que se enseña al usuario.
4. **PR 3 — ALU y flags.** Lección con un ADD que muestre por qué CY y AC no son lo mismo; fixture con operandos y flags esperados. Añadir las animaciones de ALU solo con datos reales y tras validar que la primera lección se entiende.
5. **Después del MVP:** movimiento entre registros/memoria con `MOV`, E/S con `hello`, retos con validación por estado final. Dejar aparte un ensamblador, replay general, soporte multiusuario y simulación ciclo a ciclo.

## Puertas de calidad y aceptación

- `pnpm test`, `pnpm run typecheck` y `pnpm run lint` verdes. `pnpm run conformance` con los tres recuentos de referencia (1.061, 651 y 33.971.311, respectivamente para 8080PRE, TST8080 y CPUTEST). Si se toca el camino común de ejecución, correr también `pnpm run conformance --long` antes de fusionar; ROMs externas no se versionan.
- Probar orden y valores de las operaciones de pila, estados inicial/final, PC/SP y valor final del factorial. Probar que el modo normal no genera eventos y que una captura fallida no contamina el siguiente paso.
- Regresión del debugger original: cargar, Step, Run, breakpoints y Reset; REPL/`--trace` sin cambios. En CPU visual: inicio repetible, pausa que no avanza, clics rápidos sin pasos duplicados, reinicio a mitad de fase, HALT y errores visibles, teclado y movimiento reducido. Capturas en escritorio/móvil y prueba en el portal desde el navegador del usuario; HTTP 200 solo no cuenta como QA visual.
- Aceptación didáctica: sin leer el core, una persona puede contestar **qué dirección guarda CALL, dónde quedan los bytes y por qué RET vuelve a 0x010A**, tras una sesión de unos cinco minutos.

**Punto de partida revisado:** `master` en `cf54bd5`. `src/server.ts` ya sirve el debugger, `public/` aloja la interfaz y `executeNextInstruction()` ya devuelve dirección, desensamblado y ticks; no devuelve acciones internas. Este documento describió el trabajo propuesto sobre ese punto de partida; el bloque «Estado: completado» de arriba indica qué PR cumplió cada punto y qué llegó después.

## Dirección visual

Objetivo: que la primera impresión sea «esto es un instrumento», no «esto es una página web». Referencia: terminal de fósforo ámbar de laboratorio de 1975, no un emulador de consola de videojuegos. El efecto debe servir a la lectura del dato; si tapa un número, sobra.

- **Prototipo de referencia:** `docs/mockups/cpu-visual.html` (autocontenido, sin dependencias, se abre con doble clic) y capturas `cpu-visual-desktop.png` / `cpu-visual-mobile.png`. No es una captura de pantalla de una idea: es la estética ejecutable que se propone llevar a `public/`.
- **Paleta:** ámbar fósforo `#ffb347` sobre `#07080a`, con dos acentos con significado fijo: cian `#7df9ff` para «esto acaba de cambiar» y rojo `#ff6b5e` para el puntero `SP`. Verde `#3dff9e` reservado al LED de estado. Si un color no informa, no se usa.
- **Tipografía:** una sola monoespaciada, self-hosted en `public/fonts/` (nada de Google Fonts: la app se sirve en LAN y debe funcionar sin internet). Candidatas: IBM Plex Mono o JetBrains Mono con subsets `latin`; ~30 KB woff2 por variante, `font-display: swap` y `preload` solo de la regular.
- **Efectos CRT sin coste de GPU:** scanlines con `repeating-linear-gradient` estático, viñeta con un `radial-gradient` fijo, bloom con `text-shadow`/`drop-shadow` y un bisel con `box-shadow` interno. **Sin `backdrop-filter`, sin blur animado sobre superficies grandes y sin shader WebGL:** el equipo del dueño es un i7-4712MQ de 2014 y la lección debe ir a 60 fps ahí, no en una máquina de pruebas.
- **Movimiento:** solo `transform` y `opacity`, que son las dos propiedades que el compositor anima sin repintar. El flujo del bus es `stroke-dashoffset` sobre un `path` corto; el cursor de la instrucción parpadea con `steps(1)`. Duraciones 120–260 ms para cambios de estado y 1,1 s para el flujo continuo. `prefers-reduced-motion` apaga animación y conserva **toda** la información (verificado en `cpu-visual-reduced.png`).
- **Coreografía de la lección (`CALL`):** (1) resaltar `CALL` y leer los 3 bytes; (2) PC marca la siguiente instrucción y el bus lleva `010A` a la pila; (3) `SP` baja a `EFFE` y aparecen `0A 01`; (4) el PC salta a `0111` y el resaltado se mueve. Cada fase deja un cambio visible y una frase; nunca dos a la vez.
- **Tecnología, decisión:** HTML/CSS/JS nativos y **API del navegador**, no framework. En concreto: `@property` para animar variables CSS, View Transitions para el cambio entre «debugger» y «CPU visual», Web Animations API para secuenciar fases con control de pausa y velocidad, container queries en lugar de media queries para el diagrama, `:has()` para el estado del paso, `color-mix()` para los estados atenuados. Todo soportado hoy en Chromium/Firefox/Safari estables, sin transpilar.
- **Por qué no React/Vite:** el repo es de cero dependencias y un solo paso (`ts-node`), y la lección no lo necesita: son ~15 elementos con estado secuencial, no una aplicación con rutas y caché. Añadir un bundler duplica el arranque (`pnpm run web`) y rompe el invariante de legibilidad del `AGENTS.md`. **Si el dueño quiere TSX igualmente**, la vía limpia es una app Vite aparte en `visual/` servida como estático por el mismo `server.ts`, y entonces deja de ser «el debugger»: es un producto nuevo con su propio build y sus propios tests.
- **Degradación:** si el navegador no soporta View Transitions, el cambio de vista es instantáneo; si no soporta `@property`, el flujo del bus no anima pero el estado se lee igual. Ninguna función didáctica depende de una animación.
- **Medido sobre el prototipo, no estimado:** 0 px de overflow horizontal a 430/1180/1600, contraste 11,25:1 en mnemónicos y 5,61:1 en direcciones y bytes (AA cumplido; el gris `--ink-faint` a 2,37:1 queda solo para texto decorativo), y con `prefers-reduced-motion` no se pierde ningún dato — solo se detiene el movimiento.

## PR 0 — Prototipo visual

Antes del código de CPU: llevar `docs/mockups/cpu-visual.html` a `public/` como vista estática con datos de ejemplo, enlazada desde el debugger, para validar estética y legibilidad con el dueño en el portal. Criterio de aceptación: 0 overflow horizontal a 430/1180/1600 px, contraste AA sobre fondo oscuro, `prefers-reduced-motion` sin pérdida de información y el dueño dice «sí, esto es».
