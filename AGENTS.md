# AGENTS Notes

## Principios didácticos (invariantes)

Este repo existe para **enseñar cómo funciona un 8080**, no para ganar benchmarks. Lo que sigue son restricciones duras: un cambio que las incumpla se rechaza, por muy verde que esté el CI.

- **Legibilidad antes que rendimiento.** Si un cambio hace el código más rápido pero menos claro, no entra. La única excepción es que el dueño lo pida explícitamente; en ese caso el motivo y la pérdida de claridad se documentan en el PR y en un comentario junto al código.
- **Nada de tablas de 256 entradas** para decodificar opcodes. Se mantiene la decodificación por patrones de bits y máscaras (`(opcode & MASCARA) === VALOR`, `(opcode >> N) & 0x07`), igual que el silicio. Ver [Decodificación por patrones de bits](README.md#decodificación-por-patrones-de-bits).
- **Todo comportamiento no obvio del hardware lleva un comentario con el _por qué_, no el _qué_.** El código ya dice qué hace; el comentario explica por qué el chip se comporta así. Ejemplos reales del repo:
  - El 8080 no tiene restador: resta con un adder en complemento a dos (`A + ~B + 1`). Por eso AC es el carry-out del bit 3 de esa suma y **no** un borrow; CY sí es el borrow real. Ver `applySubFlags`.
  - `ANA`/`ANI` ponen AC al OR del bit 3 de ambos operandos, no al acarreo; `ORA`/`XRA` lo dejan a 0. Ver `applyAndFlags`.
  - `DAA` calcula la corrección con los nibbles originales del acumulador antes de aplicarla; recalcularla sobre el valor ya corregido da otro resultado. Ver `decimalAdjust`.
- **Un concepto, un sitio.** Cada instrucción o familia vive en su método `execute*Instruction`. Si un caso necesita semántica propia, merece un helper con nombre (`applyAndFlags`, `decimalAdjust`) en vez de un `if` enterrado en mitad de una rama. Si dudas de dónde va un opcode, va en el método de la familia más afín.
- **Los tests también enseñan.** Un test de una rareza debe nombrar la rareza en el título y, si aporta, citar la fuente: manual Intel, ROM de diagnóstico o emulador de referencia. Un test sin contexto se borra en el primer refactor.
- **Todo fix de precisión trae tres cosas:** el caso que fallaba (entrada y salida esperada), la explicación del hardware y un test de regresión. Sin las tres, no entra.

## Repo reality check

- Single-package TypeScript project (no monorepo/workspaces).
- Package manager is `pnpm` 11.3.0 (`packageManager` field). `pnpm-lock.yaml` usa `lockfileVersion: '9.0'`, que es el formato del lockfile, no la versión de pnpm.
- Tests live under `test/` and use `node:test`: 86 llamadas a `test()` en 22 archivos. Run with `pnpm test`.

## High-value commands

- Dev run (menú): `pnpm run dev` (runs `nodemon --exec ts-node src/index.ts`). Solo imprime el menú de scripts; no ejecuta ejemplos ni produce salida `A`/`B`.
- Ejemplos: `pnpm run example` lista `hello`, `factorial`, `fibonacci`, `multiply`, `string-print` y `alu-flags`; `pnpm run example <nombre> [--trace]` ejecuta uno válido (`--trace` escribe la traza a stderr).
- REPL: `pnpm run repl [rom.COM] [--trace]` abre el debugger interactivo; la ROM opcional se carga en `0x0100`; `--trace` escribe la traza a stderr y `trace on|off` la alterna en caliente.
- One-off run without watcher: `pnpm exec ts-node src/index.ts` (sigue mostrando solo el menú).
- Typecheck: `pnpm run typecheck` (or `pnpm exec tsc --noEmit`).
- Lint: `pnpm run lint`.
- Tests: `pnpm test`.
- Run CPU diagnostic ROM: `pnpm run cpudiag [path/to/rom.COM] [--trace]` (defaults to `roms/CPUDIAG.COM`; trace to stderr).
- Conformance suite: `pnpm run conformance` (8080PRE + TST8080 + CPUTEST, ~10 s). `pnpm run conformance --long` añade 8080EXER y 8080EXM (~6 min cada uno, ~2.9e9 instrucciones). `--max-insns N` ajusta el tope.
- Web debugger: `pnpm run web` (starts HTTP server at `http://localhost:3000`).
- Compile examples: `pnpm run compile-examples` (writes `roms/examples/*.com`).

## Architecture map

- Main executable entrypoint is `src/index.ts`; only prints the available-scripts menu.
- `src/examples/`: `data.ts` defines the example bytes; `run.ts` is the `pnpm run example` runner (lists/validates names and forwards `--trace`); `01-hello.ts` … `06-alu-flags.ts` implement each example.
- `src/repl.ts`: interactive REPL/debugger (`pnpm run repl`); optional ROM loaded at `0x0100`.
- `src/cpudiag.ts`: CLI entrypoint for `pnpm run cpudiag`; optional ROM path, defaults to `roms/CPUDIAG.COM`.
- `src/disassemble.ts`: standalone disassembler (`disassembleOpcode`) used by the web debugger and tests.
- `src/CaptureDevice.ts`: device that accumulates written bytes in `output`; used to capture console/BDOS output.
- `src/ExampleComputer.ts` wires a `ConsoleDevice` onto bus write port `0x01`.
- `src/CpuDiagComputer.ts` is the diagnostic harness: `OUT 0` at `0x0000` (stop), BDOS trampoline `OUT 1 ; RET` at `0x0005`, `IN` = 0x00 on every port. Loads `.COM` at `0x0100` with `SP=0xF000`.
- `src/DiagnosticDevice.ts` implements that harness: port 0 stops the CPU, port 1 handles BDOS functions 2 and 9, reads return 0x00.
- `src/conformance.ts` runs `roms/*.COM`, compares instruction counts with the superzazu/8080 reference and prints PASS/FAIL. Default excludes the ~2.9e9-instruction exercisers; use `--long`.
- `src/server.ts` HTTP server (zero deps, `node:http`) for the web debugger; serves `public/` static files + REST API.
- `src/conformance.ts`: CLI entrypoint de `pnpm run conformance`; ejecuta los ROMs de `roms/*.COM`/`*.com` con `CpuDiagComputer`, con tope configurable (`--max-insns N`), `--long` para los exercisers y resumen PASS/FAIL contra el recuento de instrucciones de referencia.
- `public/` frontend files: `index.html`, `style.css`, `app.js` (vanilla JS).
- Core emulator pieces live under `src/core/`:
  - `Intel8080.ts` CPU + opcode dispatch (decodificación por patrones de bits).
  - `Bus.ts` RAM/device routing.
  - `Memory.ts` 64KB RAM model.
  - `Computer.ts` composition root for CPU + bus + memory. Provides `loadProgram`, `loadProgramFromFile`, `setStackPointer`, `setProgramCounter`, `executeProgram`.

## Contrato de eventos (CPU visual)

- La CPU emite `CpuEvent` solo durante un **paso observable**: `executeObservedStep` (`src/observableStep.ts`) instala el observador, ejecuta una instrucción y lo retira en `finally`. **Sin observador no se crea nada** (ni objetos ni arrays); el camino masivo `executeInstruction()` no paga captura.
- Siete tipos: `opcode-read` y `operand-read` (bytes que la CPU busca), `stack-write` y `stack-read` (llevan `stackPointer` justo después del acceso), `control-transfer` (`from` → `to`), `alu` (`operation`, `left`, `right`, `carryIn`, `result`) y `io-write` (`port`, `value`, solo si el bus aceptó la escritura).
- **Los flags no viajan en el evento a propósito.** El estado real antes y después ya se envía aparte (`visual.before` + `state`); copiarlos en `alu` crearía dos fuentes que podrían desincronizarse. Quien dibuja lee los flags del estado, no los recalcula.
- El paso visual vive en `src/observableStep.ts` y se expone en `POST /api/step?visual=1`, que devuelve `visual: { before, events }`. El navegador reproduce esos eventos; no reejecuta ni simula instrucciones en JS.

## Opcode coverage

Set oficial completo del Intel 8080 implementado (~244 opcodes), incluyendo DAA, CMA, XTHL, PCHL, DI, EI y RST 0-7. Los 12 opcodes indocumentados (`0x08, 0x10, 0x18, 0x20, 0x28, 0x30, 0x38, 0xCB, 0xD9, 0xDD, 0xED, 0xFD`) lanzan `Opcode no soportado`.

## Agent gotchas

- Para añadir un opcode nuevo, encuentra el método `execute*Instruction` más afín y agrega una rama. La decodificación por máscaras es un invariante (ver «Principios didácticos»).
- `Bus` auto-inicializa un `Memory` en su constructor para que los tests puedan usarlo sin `connectMemory`. El `cpu` sí requiere `connectCPU` (usa `definite assignment`).
- `Computer.executeProgram()` corre `while (!cpu.halted)`. No resetea PC.
- Hay dos caminos de ejecución: `cpu.executeInstruction()` (sin metadatos, para bucles masivos) y `cpu.executeNextInstruction()` (devuelve desensamblado/ticks, para REPL y debugger). No añadas trabajo por instrucción al primero.
- `OUT 0` detiene la emulación poniendo `halted = true`; no es un `HLT` real, pero el bucle de ejecución no distingue ambos.
