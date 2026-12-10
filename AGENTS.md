# AGENTS Notes

## Repo reality check

- Single-package TypeScript project (no monorepo/workspaces).
- Package manager is `pnpm` 11.3.0 (`packageManager` field). `pnpm-lock.yaml` usa `lockfileVersion: '9.0'`, que es el formato del lockfile, no la versión de pnpm.
- Tests live under `test/` and use `node:test`: 54 llamadas a `test()` en 17 archivos. Run with `pnpm test`.

## High-value commands

- Dev run (menú): `pnpm run dev` (runs `nodemon --exec ts-node src/index.ts`). Solo imprime el menú de scripts; no ejecuta ejemplos ni produce salida `A`/`B`.
- Ejemplos: `pnpm run example` lista `hello`, `factorial`, `fibonacci`, `multiply` y `string-print`; `pnpm run example <nombre> [--trace]` ejecuta uno válido (`--trace` escribe la traza a stderr).
- REPL: `pnpm run repl [rom.COM]` abre el debugger interactivo; la ROM opcional se carga en `0x0100`. No soporta `--trace`.
- One-off run without watcher: `pnpm exec ts-node src/index.ts` (sigue mostrando solo el menú).
- Typecheck: `pnpm run typecheck` (or `pnpm exec tsc --noEmit`).
- Lint: `pnpm run lint`.
- Tests: `pnpm test`.
- Run CPU diagnostic ROM: `pnpm run cpudiag [path/to/rom.COM] [--trace]` (defaults to `roms/CPUDIAG.COM`; trace to stderr).
- Web debugger: `pnpm run web` (starts HTTP server at `http://localhost:3000`).
- Compile examples: `pnpm run compile-examples` (writes `roms/examples/*.com`).

## Architecture map

- Main executable entrypoint is `src/index.ts`; only prints the available-scripts menu.
- `src/examples/`: `data.ts` defines the example bytes; `run.ts` is the `pnpm run example` runner (lists/validates names and forwards `--trace`); `01-hello.ts` … `05-string-print.ts` implement each example.
- `src/repl.ts`: interactive REPL/debugger (`pnpm run repl`); optional ROM loaded at `0x0100`.
- `src/cpudiag.ts`: CLI entrypoint for `pnpm run cpudiag`; optional ROM path, defaults to `roms/CPUDIAG.COM`.
- `src/disassemble.ts`: standalone disassembler (`disassembleOpcode`) used by the web debugger and tests.
- `src/CaptureDevice.ts`: device that accumulates written bytes in `output`; used to capture console/BDOS output.
- `src/ExampleComputer.ts` wires a `ConsoleDevice` onto bus write port `0x01`.
- `src/CpuDiagComputer.ts` wires a `BdosDevice` on port `0xFF` and patches a CP/M BDOS trampoline at `0x0005` to run `.COM` diagnostic ROMs.
- `src/server.ts` HTTP server (zero deps, `node:http`) for the web debugger; serves `public/` static files + REST API.
- `src/conformance.ts`: CLI entrypoint de `pnpm run conformance`; ejecuta todos los ROMs de `roms/*.COM`/`*.com` con `CpuDiagComputer`, con tope de instrucciones configurable (`--max-insns N`) y resumen PASS/FAIL.
- `public/` frontend files: `index.html`, `style.css`, `app.js` (vanilla JS).
- Core emulator pieces live under `src/core/`:
  - `Intel8080.ts` CPU + opcode dispatch (decodificación por patrones de bits).
  - `Bus.ts` RAM/device routing.
  - `Memory.ts` 64KB RAM model.
  - `Computer.ts` composition root for CPU + bus + memory. Provides `loadProgram`, `loadProgramFromFile`, `setStackPointer`, `setProgramCounter`, `executeProgram`.

## Opcode coverage

Set oficial completo del Intel 8080 implementado (~244 opcodes), incluyendo DAA, CMA, XTHL, PCHL, DI, EI y RST 0-7. Los 12 opcodes indocumentados (`0x08, 0x10, 0x18, 0x20, 0x28, 0x30, 0x38, 0xCB, 0xD9, 0xDD, 0xED, 0xFD`) lanzan `Opcode no soportado`.

## Agent gotchas

- Toda la decodificación se hace en métodos `execute*Instruction` con máscaras de bits. Para añadir un opcode nuevo, encuentra el método más afín y agrega una rama; evita reintroducir tablas grandes.
- `Bus` auto-inicializa un `Memory` en su constructor para que los tests puedan usarlo sin `connectMemory`. El `cpu` sí requiere `connectCPU` (usa `definite assignment`).
- `Computer.executeProgram()` corre `while (!cpu.halted)`. No resetea PC.
