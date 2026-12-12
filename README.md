# Intel8080TS

[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Tests](https://img.shields.io/badge/tests-86%2F86-brightgreen)](#tests)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![pnpm](https://img.shields.io/badge/pnpm-11.3.0-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)

Emulador del procesador **Intel 8080** escrito en TypeScript con fines **didácticos**. Implementa el set de instrucciones oficial completo (244 opcodes), una arquitectura modular CPU/Bus/Memory/Device y un stub mínimo de CP/M BDOS que permite correr binarios `.COM` reales de diagnóstico.

El objetivo no es ser el emulador más rápido del mundo, sino el más **legible** y **didáctico** posible: cada decisión privilegia la claridad y la cercanía al hardware real sobre la optimización.

---

## Tabla de contenidos

- [Características](#características)
- [Inicio rápido](#inicio-rápido)
- [Scripts disponibles](#scripts-disponibles)
- [Web debugger](#web-debugger)
- [API HTTP](#api-http)
- [Arquitectura](#arquitectura)
- [Cómo leer este emulador](#cómo-leer-este-emulador)
- [Decodificación por patrones de bits](#decodificación-por-patrones-de-bits)
- [Cobertura de opcodes](#cobertura-de-opcodes)
- [Cómo extender el emulador](#cómo-extender-el-emulador)
- [Validación con CPUDIAG](#validación-con-cpudiag)
- [Tests](#tests)
- [Pila tecnológica](#pila-tecnológica)
- [Roadmap y limitaciones](#roadmap-y-limitaciones)
- [Recursos](#recursos)
- [Licencia](#licencia)

---

## Características

- **Set de instrucciones oficial completo**: 244 opcodes del Intel 8080 implementados, incluyendo DAA, XTHL, PCHL, DI/EI y RST 0-7.
- **64 KB de RAM plana** modelada con `Uint8Array`.
- **Bus de I/O** con dispositivos conectables a puertos individuales.
- **Carga de binarios `.COM`** desde disco con `loadProgramFromFile`.
- **Stub CP/M BDOS** (funciones 2 y 9) para correr ROMs de diagnóstico estándar.
- **Suite de 86 tests** unitarios e integración (`node:test`, sin dependencias) en 22 archivos.
- **Ejemplos ejecutables** (`hello`, `factorial`, `fibonacci`, `multiply`, `string-print`, `alu-flags`) y **REPL** interactivo para depurar paso a paso.
- **Disassembler básico** integrado: cada instrucción ejecutada devuelve su mnemónico.
- **Web debugger interactivo** con panel de registros, disassembly, memoria, breakpoints y log de salida.
- **Sin dependencias en runtime**: solo `node:fs`, `node:process` y `Uint8Array`.

---

## Inicio rápido

### Requisitos

- Node.js ≥ 20
- pnpm ≥ 11.3.0

> Nota: `lockfileVersion: '9.0'` en `pnpm-lock.yaml` es la versión del **formato del lockfile**, no la versión de pnpm.

### Instalación

```bash
git clone https://github.com/<tu-usuario>/Intel8080TS.git
cd Intel8080TS
pnpm install
```

### Primeros pasos

`pnpm run dev` no ejecuta ningún programa: levanta `nodemon` sobre `src/index.ts` y solo imprime el menú de scripts disponibles (no corre código de 9 bytes ni produce `A`/`B`).

```bash
pnpm run dev
```

Para ejecutar un ejemplo real:

```bash
# Sin nombre: lista hello, factorial, fibonacci, multiply, string-print y alu-flags
pnpm run example

# hello carga 9 bytes en 0x0100: MVI A,'A' ; OUT 1 ; MVI A,'B' ; OUT 1 ; HLT
pnpm run example hello
```

Salida de `pnpm run example hello`:

```
AB
```

Otro ejemplo, que imprime una cadena terminada en `$`:

```bash
pnpm run example string-print
```

Salida:

```
Hello, 8080!
```

Los nombres válidos son exactamente `hello`, `factorial`, `fibonacci`, `multiply`, `string-print` y `alu-flags`; un nombre desconocido imprime el uso y termina con código 1.

`--trace` está soportado por `example`, `cpudiag` y `repl`, y envía la traza de instrucciones a **stderr**:

```bash
pnpm run example hello --trace 2> trace.log
pnpm run cpudiag --trace 2> trace.log
pnpm run repl roms/examples/hello.com --trace 2> trace.log
```

Dentro del REPL, `trace on` y `trace off` encienden y apagan la traza sin reiniciar la sesión. Con la traza activa, `step` no vuelve a imprimir la instrucción por stdout: la línea ya la escribe la traza por stderr. Sin traza, `step` la imprime por stdout como siempre; los avisos (`CPU halted.`) y los errores se imprimen en ambos casos.

### Correr la suite de tests

```bash
pnpm test
```

### Correr un diagnóstico real

```bash
# Descarga CPUDIAG.COM en roms/ (ver roms/README.md)
# Sin argumentos usa roms/CPUDIAG.COM por defecto
pnpm run cpudiag

# También acepta otra ROM opcional
pnpm run cpudiag roms/TST8080.COM
```

---

## Scripts disponibles

| Script                                 | Uso / descripción                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                            | Compila `tsconfig.test.json` a `.tmp-test/` y ejecuta la suite con `node --test`.                                                      |
| `pnpm run dev`                         | Ejecuta `src/index.ts` con `nodemon`; solo imprime el menú de scripts disponibles.                                                      |
| `pnpm run cpudiag [rom.COM] [--trace]` | Corre un ROM de diagnóstico (por defecto `roms/CPUDIAG.COM`); `--trace` escribe la traza en stderr.                                    |
| `pnpm run example [nombre] [--trace]`  | Lista los ejemplos o ejecuta uno válido (`hello`, `factorial`, `fibonacci`, `multiply`, `string-print`, `alu-flags`); `--trace` va a stderr. |
| `pnpm run repl [rom.COM] [--trace]`    | Abre el REPL interactivo; la ROM opcional se carga en `0x0100`; `--trace` escribe la traza en stderr y `trace on|off` la alterna. Con la traza activa, `step` no duplica la línea por stdout. |
| `pnpm run web`                         | Inicia el debugger web en `http://localhost:3000`.                                                                                     |
| `pnpm run typecheck`                   | Verifica tipos con `tsc --noEmit`.                                                                                                     |
| `pnpm run lint`                        | Ejecuta ESLint.                                                                                                                        |
| `pnpm run lint:fix`                    | Aplica correcciones automáticas de ESLint.                                                                                             |
| `pnpm run format`                      | Formatea con Prettier.                                                                                                                 |
| `pnpm run format:check`                | Verifica formato sin escribir.                                                                                                         |
| `pnpm run verify`                      | Gate completo del CI: typecheck + lint + format:check + tests.                                                                         |
| `pnpm run compile-examples`            | Compila los ejemplos a `roms/examples/*.com`.                                                                                          |

---

## CI

Cada push a `master` y cada PR contra `master` ejecuta GitHub Actions
(`.github/workflows/ci.yml`) en Ubuntu, con Node 22 y pnpm 11.3.0:

1. `pnpm install --frozen-lockfile`
2. `pnpm run verify` (typecheck + lint + `format:check` + tests)

**Qué queda fuera:** la suite de conformidad no corre en CI porque los ROMs de
diagnóstico (`8080PRE`, `CPUTEST`, `8080EXER`…) no se versionan por procedencia
y licencia. Ese chequeo queda como comando manual:

```bash
pnpm run conformance          # ROMs cortos (~10 s)
pnpm run conformance --long   # añade 8080EXER y 8080EXM (~6 min cada uno)
```

Para reproducir el CI en local:

```bash
pnpm install --frozen-lockfile
pnpm run verify
```

## Web debugger

El proyecto incluye un debugger web que corre en `http://localhost:3000`:

```bash
pnpm run web
```

Características:

- Panel de **registros** y **flags** con resaltado de cambios.
- **Disassembly** con la instrucción actual marcada y breakpoints clickeables.
- Vista de **memoria** en hex/ASCII con navegación a la dirección del PC.
- **Log** separado para salida de consola (puerto `0x01`) y BDOS (puerto `0xFF`).
- Carga rápida de ROMs de diagnóstico y ejemplos desde un dropdown.
- Atajos de teclado: `S` (step), `R` (run), `Esc` (stop), `Backspace` (reset).

### CPU visual: tres lecciones de cinco minutos

La vista **CPU visual** explica, fase a fase, cómo una instrucción mueve datos. No reimplementa la CPU en el navegador: reproduce los accesos que el servidor ya capturó con `POST /api/step?visual=1`.

1. Arranca `pnpm run web` y abre `http://localhost:3000`.
2. Pulsa **CPU visual** en la barra superior.
3. Elige la lección en el selector **Lección** y pulsa **Cargar lección**. Cada lección trae su propia ROM (`factorial.com`, `alu-flags.com` o `hello.com`), cargada en `0x0100`; cambiar de lección descarta el programa anterior.
4. Avanza con **Siguiente instrucción** y recorre el relato de cada paso con **Siguiente fase**.

**CALL y RET — ¿adónde vuelve RET?** (`factorial.com`). En `0x0107` hay un `CALL 0x0111`; la lección pide predecir qué dirección se guarda en la pila antes de ejecutarlo. Las fases muestran la búsqueda de los 3 bytes, la escritura del byte alto en `0xEFFF`, la del bajo en `0xEFFE` y el salto a `0x0111`. Siguiendo hasta el `RET` de `0x011A`, `SP` vuelve a `0xF000` mientras los bytes `0A 01` siguen en `0xEFFE`/`0xEFFF`: la pila no se borra, solo se mueve el puntero.

**ALU y flags — dos acarreos** (`alu-flags.com`). Recorre `ADD`, `ADI` y `DAA` con la tarjeta de la ALU delante: `0x0F + 0x01` desborda el nibble bajo (AC=1, CY=0), `0x80 + 0x80` desborda el byte (CY=1, AC=0) y `DAA` corrige `0x11` a `0x17` usando los flags reales. Es la misma secuencia que imprime `pnpm run example alu-flags`.

**OUT y E/S — de dónde sale la A** (`hello.com`). `MVI` carga un byte en `A`, `OUT 1` lo entrega al puerto y `HLT` detiene la CPU. La lección cierra con la idea incómoda: la CPU nunca imprimió `AB`; escribió `0x41` y `0x42` en un puerto y el dispositivo los convirtió en texto.

Controles: **Siguiente instrucción**, **Siguiente fase**, **Reproducir/Pausar** con velocidad ×1/×2/×4 y **Reiniciar lección**. Con `prefers-reduced-motion` no hay animaciones, pero todos los datos y textos siguen visibles.

El servidor comparte una única sesión de CPU: usa una pestaña a la vez mientras trabajas con el debugger o con la lección.

Los ejemplos se compilan a binarios `.com` con:

```bash
pnpm run compile-examples
```

---

## API HTTP

`pnpm run web` sirve el debugger y una API JSON sobre una **única sesión de CPU** compartida: usa una pestaña a la vez. Las direcciones que viajan por query (`addr`, `programCounter`, `stackPointer`) se interpretan en hexadecimal (`0x0100` o `0100`); `/api/breakpoint` recibe `address` numérica en el JSON.

| Método | Ruta               | Parámetros                                                         | Para qué sirve                                                                 |
| ------ | ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `GET`  | `/api/state`       | —                                                                  | Registros, flags, breakpoints y salida de consola/BDOS de la sesión.           |
| `GET`  | `/api/breakpoints` | —                                                                  | Lista ordenada de breakpoints activos.                                         |
| `GET`  | `/api/roms`        | —                                                                  | Ficheros `.com` de `roms/` con nombre y ruta relativa (el filtro distingue mayúsculas: los `.COM` no aparecen). |
| `GET`  | `/api/examples`    | —                                                                  | Ejemplos compilados de `roms/examples/`.                                       |
| `GET`  | `/api/memory`      | `addr` (def. `0x0000`), `count` (def. 256, máx. 4096)               | Bytes de RAM desde `addr`.                                                     |
| `GET`  | `/api/disasm`      | `addr` (def. `0x0100` con programa cargado), `count` (def. 20, máx. 256) | Desensambla `count` instrucciones desde `addr`.                            |
| `POST` | `/api/step`        | `visual=1` (opcional)                                              | Ejecuta una instrucción; con `visual=1` añade `visual: { before, events }`.     |
| `POST` | `/api/run`         | JSON `{ maxInstructions }` (def. 100000)                           | Corre hasta `HLT`, el tope o un breakpoint.                                    |
| `POST` | `/api/reset`       | JSON `{ programCounter, stackPointer }` (hex)                      | Reinicia registros, flags y salida; no borra la RAM.                           |
| `POST` | `/api/load`        | `addr` (def. `0x0100`) + JSON `{ path }` o cuerpo binario          | Carga un programa y deja `SP=0xF000`.                                          |
| `POST` | `/api/breakpoint`  | JSON `{ action, address }`: `set`, `remove` o `clear`              | Añade, quita o limpia breakpoints.                                             |

---

## Arquitectura

El emulador se compone de cuatro piezas principales en `src/core/` más capas de aplicación en `src/`:

```mermaid
graph TD
    User[Programa del usuario / .COM] --> Computer
    Computer[Computer<br/><i>composition root</i>]
    Computer --> CPU[Intel8080<br/><i>CPU + decoder</i>]
    Computer --> Bus
    Computer --> Memory[Memory<br/><i>64 KB RAM</i>]
    CPU <--> Bus
    Bus --> Memory
    Bus --> WriteDev[Write Devices<br/><i>port → Device</i>]
    Bus --> ReadDev[Read Devices<br/><i>port → Device</i>]
    WriteDev --> ConsoleDevice
    WriteDev --> DiagDevice[DiagnosticDevice]
    ReadDev --> CustomDev[Tu Device personalizado]
```

### Núcleo (`src/core/`)

| Archivo        | Responsabilidad                                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Intel8080.ts` | CPU: registros, flags, decodificación por patrones, dispatch de opcodes.                                                                                          |
| `Bus.ts`       | Router entre CPU, memoria y dispositivos I/O por puerto.                                                                                                          |
| `Memory.ts`    | RAM lineal de 64 KB.                                                                                                                                              |
| `Device.ts`    | Interfaz mínima `{ read(port), write(port, value) }`.                                                                                                             |
| `Computer.ts`  | Composition root: cablea CPU + Bus + Memory; expone API pública (`loadProgram`, `loadProgramFromFile`, `setStackPointer`, `setProgramCounter`, `executeProgram`). |

### Aplicaciones de ejemplo (`src/`)

| Archivo                  | Descripción                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`               | Entry point de `pnpm run dev`: imprime el menú de scripts; **no ejecuta ningún programa**.                                      |
| `examples/data.ts`       | Definiciones de los 6 ejemplos: nombre, descripción y bytes.                                                                    |
| `examples/run.ts`        | Runner de `pnpm run example`: sin nombre lista los ejemplos, valida el nombre y propaga `--trace`.                              |
| `examples/01-hello.ts`   | `hello`: imprime `AB` por el puerto `0x01`.                                                                                     |
| `examples/02-factorial.ts` | `factorial`: calcula 5! con `CALL`/`RET` y `DCR`/`JNZ`.                                                                        |
| `examples/03-fibonacci.ts` | `fibonacci`: guarda 10 números de Fibonacci en memoria.                                                                        |
| `examples/04-multiply.ts`  | `multiply`: multiplica 7 × 6 usando una subrutina.                                                                             |
| `examples/05-string-print.ts` | `string-print`: imprime una cadena `$`-terminada con un bucle `CMP`.                                                        |
| `examples/06-alu-flags.ts` | `alu-flags`: muestra por qué AC (acarreo del nibble) y CY (acarreo del byte) no son lo mismo, con `ADD`/`ADI`/`DAA`.        |
| `ExampleComputer.ts`     | Conecta `ConsoleDevice` al puerto `0x01`.                                                                                       |
| `ConsoleDevice.ts`       | Device que imprime caracteres en `stdout`.                                                                                      |
| `CpuDiagComputer.ts`     | Harness de diagnóstico: `OUT 0` en `0x0000`, trampolín BDOS (`OUT 1 ; RET`) en `0x0005`; `runDiagnostic` carga la ROM en `0x0100` con `SP=0xF000`. |
| `DiagnosticDevice.ts`    | E/S del harness de tests: `OUT 0` = stop, `OUT 1` = BDOS (funciones 2 y 9), `IN` = 0x00.                                          |
| `cpudiag.ts`             | CLI `pnpm run cpudiag`: ROM opcional; sin argumento usa `roms/CPUDIAG.COM`; `--trace` escribe en stderr.                       |
| `repl.ts`                | REPL `pnpm run repl`: ROM opcional cargada en `0x0100`; comandos `step`, `run`, breakpoints, `regs`, `mem`, `disasm`, `trace on|off`. |
| `server.ts`              | Servidor HTTP (`node:http`, sin dependencias): sirve `public/` y la [API HTTP](#api-http) sobre una única CPU compartida.            |
| `observableStep.ts`      | Paso observable opt-in (`executeObservedStep`): instala el observador, ejecuta una instrucción y lo retira en `finally`. Lo usan el debugger y el ejemplo `alu-flags`. |
| `CaptureDevice.ts`       | Device que acumula en `output` los bytes escritos; captura la salida de consola y BDOS.                                          |
| `disassemble.ts`         | Desensamblador (`disassembleOpcode`) que usan el debugger web y los tests.                                                        |

El frontend vive en `public/`: `index.html`, `style.css` y `app.js` forman el debugger; `cpu-visual.css` y `cpu-visual.js` añaden la vista CPU visual, que reproduce los eventos capturados por el servidor sin framework ni build.

Los únicos nombres válidos para `pnpm run example` son `hello`, `factorial`, `fibonacci`, `multiply`, `string-print` y `alu-flags`.

### Flujo de ejecución

```mermaid
sequenceDiagram
    participant Code as Programa .COM
    participant CPU as Intel8080
    participant Bus
    participant RAM as Memory
    participant Dev as Device

    loop hasta HLT
        CPU->>Bus: readRam(PC)
        Bus->>RAM: read(PC)
        RAM-->>CPU: opcode
        CPU->>CPU: decodifica por máscara de bits
        alt opcode I/O
            CPU->>Bus: writeDevice(port, A)
            Bus->>Dev: write(port, value)
        else opcode memoria
            CPU->>Bus: readRam/writeRam
            Bus->>RAM: read/write
        end
    end
```

---

## Cómo leer este emulador

Si abres el repo para aprender cómo funciona un CPU por dentro, este es el orden con menos fricción. No hace falta leerlo todo: cada paso existe para que el siguiente se entienda sin saltos.

### Orden de lectura recomendado

1. **`src/index.ts`** — el menú de scripts. No ejecuta ningún programa; sirve para saber qué se le puede pedir al repo antes de tocar código.
2. **`src/core/Computer.ts`** — el _composition root_. Crea CPU, bus y memoria y los cablea entre sí. Si entiendes este archivo, el resto encaja: todo lo demás cuelga de aquí.
3. **`src/core/Memory.ts` y `src/core/Bus.ts`** — lo simple primero. `Memory` es un `Uint8Array` de 64 KB con direcciones enmascaradas a 16 bits; `Bus` es un router: memoria a un lado, dispositivos indexados por puerto al otro, y un error claro si nadie está conectado. Sin lógica de CPU, se leen en cinco minutos.
4. **`src/core/Intel8080.ts`** — la CPU, y el archivo grande del repo. No lo leas de arriba abajo: ve por familias. Empieza por `executeTransferInstruction` (MOV/MVI/LXI), sigue con `executeAluInstruction` y `executeControlFlowInstruction`, y deja `executeMiscInstruction` (HLT, IN/OUT, XTHL, PCHL, DI/EI) para el final. Ojo: `CMA` y `DAA` viven en `executeRotateInstruction`, junto a las rotaciones. Cada familia es independiente del resto.
5. **`src/ConsoleDevice.ts` y `src/DiagnosticDevice.ts`** — los dos dispositivos reales, y los dos modelos mentales de E/S: uno escribe caracteres en stdout; el otro implementa el convenio de los ROMs de CP/M (`OUT 0` detiene la emulación, `OUT 1` es la entrada BDOS). Con estos dos ya sabes cómo se conecta hardware simulado.
6. **`src/conformance.ts`** — cómo se demuestra que todo lo anterior es correcto: los mismos ROMs de diagnóstico contra un emulador de referencia, comparando el número exacto de instrucciones ejecutadas. Es lo que convierte «parece que funciona» en «funciona».

El diagrama de [Flujo de ejecución](#flujo-de-ejecución) resume el ciclo fetch → decode → execute que vas a ver repetido en el paso 4.

### Quiero entender X → lee Y

| Quiero entender… | Lee… |
| --- | --- |
| Registros, pares y el pseudo-registro `M` | `Register` y `readRegisterOrMemory` en `src/core/Intel8080.ts`. `M` no es un registro: es `(HL)`, memoria. |
| Flags y PSW | `enum Flag`, `getFlagsByte`/`setFlagsFromByte` y el comentario del layout en `Intel8080.ts`. Los bits 5, 3 y 1 del byte de flags son fijos; si los tocas, `PUSH PSW` deja de hacer round-trip. |
| Decodificación por máscaras | [Decodificación por patrones de bits](#decodificación-por-patrones-de-bits) y la cadena de `executeOpcode` al final de `Intel8080.ts`. |
| Ciclo de instrucción | `executeInstruction` (sin metadatos, para bucles masivos) y `executeNextInstruction` (devuelve desensamblado y ticks, para REPL y debugger). El porqué de los dos caminos está en sus comentarios. |
| Conectar un dispositivo | [Conectar un dispositivo I/O propio](#1-conectar-un-dispositivo-io-propio) y `connectDeviceToWritePort` en `src/core/Bus.ts`. |
| Añadir una instrucción | [Añadir un opcode nuevo](#4-añadir-un-opcode-nuevo) y la tabla de [Cobertura de opcodes](#cobertura-de-opcodes) para saber en qué familia cae. |
| Validar un cambio | [Validación con CPUDIAG](#validación-con-cpudiag), [Suite de conformidad](#suite-de-conformidad) y [Tests](#tests). |

### Tres bugs que enseñan

1. **AC en la resta no es borrow.** Es tentador implementar `SUB` como `A - B` y activar AC cuando hay préstamo. El 8080 no tiene restador: suma `A + ~B + 1`, y AC es el carry-out del bit 3 de esa suma, con el nibble bajo del sustraendo invertido. CY sí es el borrow real. Ver `applySubFlags`.
2. **`ANA` calcula AC distinto que las demás lógicas.** `ORA` y `XRA` ponen AC a 0, pero `ANA`/`ANI` lo ponen al OR del bit 3 de ambos operandos. No se deduce de la tabla de instrucciones: está en el manual y lo comprueba CPUTEST. Ver `applyAndFlags`.
3. **`DAA` depende de AC.** No convierte a BCD: corrige un resultado binario usando AC y CY de la operación anterior. La corrección se calcula con los nibbles originales antes de aplicarla, porque recalcularla sobre el valor ya corregido da otro número. Ver `decimalAdjust`.

Los tres tienen test de regresión en `test/alu-instructions.test.ts`. Y la moraleja es la de siempre: pasar los tests unitarios no demuestra que un CPU sea correcto; pasarlo contra la referencia, con los mismos ROMs y el mismo número de instrucciones, sí.

---

## Decodificación por patrones de bits

Este es el corazón pedagógico del proyecto. En vez de mantener una tabla de 256 entradas con un `case` por opcode, **agrupamos familias enteras de instrucciones reconociendo bits fijos dentro del byte de opcode**. Es exactamente como decodifica el silicio del 8080.

### Ejemplo: la familia `MOV destino, origen`

Los 63 opcodes `MOV r,r` ocupan el rango `0x40-0x7F` y siempre tienen el siguiente formato:

```
 7 6 5 4 3 2 1 0
┌─┬─┬─┬─┬─┬─┬─┬─┐
│0│1│ D D D │ S S S │
└─┴─┴─┴─┴─┴─┴─┴─┘
   │   │       │
   │   │       └── registro origen  (3 bits → 8 opciones)
   │   └────────── registro destino (3 bits → 8 opciones)
   └────────────── prefijo "01" identifica MOV
```

En código TypeScript se reduce a:

```ts
if (opcode >= 0x40 && opcode <= 0x7f && opcode !== 0x76) {
  const destino = (opcode >> 3) & 0x07 // extrae bits 5-3
  const origen = opcode & 0x07 // extrae bits 2-0
  this.writeRegisterOrMemory(destino, this.readRegisterOrMemory(origen))
}
```

Una rama cubre **63 opcodes**. El mapa de códigos a registros (`['B','C','D','E','H','L','M','A']`) refleja literalmente el cableado del chip.

### Las dos operaciones clave

| Operación                   | Para qué sirve                                                   |
| --------------------------- | ---------------------------------------------------------------- |
| `(opcode & MASK) === VALOR` | Verifica que los bits "fijos" de una familia coincidan.          |
| `(opcode >> N) & 0x07`      | Extrae un campo de 3 bits (registro/condición) de la posición N. |

### Ventajas frente al enfoque tabular

| Enfoque tabular ingenuo                         | Decodificación por patrones                   |
| ----------------------------------------------- | --------------------------------------------- |
| 256 entradas escritas a mano                    | ~30 ramas `if`                                |
| `MOV B,B`, `MOV B,C`, ... duplicados            | Una sola rama cubre los 63 MOV                |
| Cambiar la implementación de MOV → 63 ediciones | Un solo lugar                                 |
| No refleja el diseño físico del chip            | Refleja cómo el hardware realmente decodifica |

Toda la decodificación del proyecto sigue este patrón, distribuida en métodos `execute*Instruction` por familia.

---

## Cobertura de opcodes

| Familia                                                                                           | Opcodes | Implementada en                   |
| ------------------------------------------------------------------------------------------------- | ------: | --------------------------------- |
| Transferencia (`MOV`, `MVI`, `LXI`)                                                               |      75 | `executeTransferInstruction`      |
| ALU (`ADD/ADC/SUB/SBB/ANA/XRA/ORA/CMP`, `INR/DCR`, inmediatos)                                    |      88 | `executeAluInstruction`           |
| Control de flujo (`JMP`, `Jcc`)                                                                   |       9 | `executeControlFlowInstruction`   |
| Pila (`PUSH`, `POP`)                                                                              |       8 | `executeStackInstruction`         |
| Subrutina (`CALL`, `RET`, `Ccc`, `Rcc`, `RST 0-7`)                                                |      26 | `executeSubroutineInstruction`    |
| Rotación y flags (`RLC`, `RRC`, `RAL`, `RAR`, `STC`, `CMC`)                                       |       6 | `executeRotateInstruction`        |
| Memoria/pares (`INX`, `DCX`, `DAD`, `XCHG`, `SPHL`, `LDA`, `STA`, `LHLD`, `SHLD`, `LDAX`, `STAX`) |      22 | `executeMemoryAndPairInstruction` |
| Misceláneos (`NOP`, `HLT`, `IN`, `OUT`, `DAA`, `CMA`, `XTHL`, `PCHL`, `DI`, `EI`)                 |      10 | `executeMiscInstruction`          |
| **Total**                                                                                         | **244** |                                   |

### Opcodes no soportados

Los 12 opcodes **indocumentados** del 8080 lanzan `Opcode no soportado` en runtime:

```
0x08  0x10  0x18  0x20  0x28  0x30  0x38
0xCB  0xD9  0xDD  0xED  0xFD
```

En el 8080 real, estos son alias de `NOP`, `JMP`, `CALL` y `RET`. Ningún programa bien escrito los usa.

---

## Cómo extender el emulador

### 1. Conectar un dispositivo I/O propio

Cualquier objeto que implemente la interfaz `Device` puede engancharse a un puerto:

```ts
import { Device } from './core/Device'
import { Computer } from './core/Computer'

class LedDevice implements Device {
  read(port: number): number {
    throw new Error(`LED no soporta lectura en puerto ${port}`)
  }

  write(port: number, value: number): void {
    console.log(`LED #${port}: ${value.toString(2).padStart(8, '0')}`)
  }
}

const computer = new Computer()
computer.bus.connectDeviceToWritePort(0x10, new LedDevice())
```

Ahora cualquier instrucción `OUT 0x10` invocará tu `LedDevice.write`.

### 2. Cargar y correr un programa propio

```ts
import { Computer } from './core/Computer'

const computer = new Computer()

// MVI A,0x42 ; OUT 0x01 ; HLT
const program = [0x3e, 0x42, 0xd3, 0x01, 0x76]

computer.loadProgram(program, 0x0000)
computer.setStackPointer(0xf000)
computer.executeProgram()
```

### 3. Correr un binario `.COM` de CP/M

```ts
import { CpuDiagComputer } from './CpuDiagComputer'

const computer = new CpuDiagComputer()
computer.runDiagnostic('roms/CPUDIAG.COM')
```

### 4. Añadir un opcode nuevo

Identifica la familia del opcode y agrega una rama en el método `execute*Instruction` correspondiente. Por ejemplo, para añadir un hipotético `XYZ` con patrón fijo `11_xx_x101`:

```ts
if ((opcode & 0xc7) === 0xc5) {
  // tu lógica aquí
  return { Disassemble: 'XYZ', Ticks: 4 }
}
```

**No reintroduzcas tablas grandes** — eso rompería el estilo unificado de decodificación.

---

## Validación con CPUDIAG

**CPUDIAG.COM** (Microcosm Associates, 1980) es el programa de diagnóstico estándar para validar emuladores 8080. Verifica el set de instrucciones e imprime un veredicto.

### Setup

1. Descarga `CPUDIAG.COM` (~2 KB) — ver `roms/README.md` para fuentes.
2. Colócalo en `roms/CPUDIAG.COM`.
3. Ejecuta:

```bash
pnpm run cpudiag
```

### Salida esperada

```
MICROCOSM ASSOCIATES 8080/8085 CPU DIAGNOSTIC
 VERSION 1.0  (C) 1980

 CPU IS OPERATIONAL
```

### Cómo funciona el harness de diagnóstico

`CpuDiagComputer` replica el convenio de los harnesses clásicos del 8080
(el mismo que usa [superzazu/8080](https://github.com/superzazu/8080)):

- `0x0000`: `OUT 0` — vector de warm boot y **señal de fin de test**. Si el
  programa salta a 0, la emulación se detiene (no hace falta `HLT`).
- `0x0005`: `OUT 1 ; RET` — entrada BDOS de CP/M. La llamada acaba en
  `DiagnosticDevice`, que inspecciona los registros:
  - `C == 2`: imprime el carácter de `E`.
  - `C == 9`: imprime la cadena `$`-terminada apuntada por `DE`.
- `IN` en cualquier puerto devuelve `0x00` (no hay teclado ni sensores).

Este convenio hace que los recuentos de instrucciones sean comparables con
el emulador de referencia.

### Suite de conformidad

`pnpm run conformance` ejecuta los ROMs de `roms/` y compara el número de
instrucciones con la referencia:

```bash
pnpm run conformance          # 8080PRE + TST8080 + CPUTEST (~10 s)
pnpm run conformance --long   # añade 8080EXER y 8080EXM (~6 min cada uno)
```

Salida esperada (referencia: superzazu/8080):

| ROM          | Instrucciones | Resultado |
| ------------ | ------------- | --------- |
| `8080PRE.COM`  | 1.061         | PASS      |
| `TST8080.COM`  | 651           | PASS      |
| `CPUTEST.COM`  | 33.971.311    | PASS      |
| `8080EXER.COM` | 2.919.043.197 | PASS      |
| `8080EXM.COM`  | 2.919.050.698 | PASS      |

Los exercisers están fuera de la pasada por defecto porque cada uno ronda
los 2.900 millones de instrucciones. Para correr un único ROM:

```bash
pnpm run cpudiag roms/CPUTEST.COM
```

---

## Tests

La suite usa `node:test` (incluido en Node.js, sin dependencias). Se compila a `.tmp-test/` antes de ejecutarse.

```bash
pnpm test
```

Cobertura actual: **86 tests** (86 llamadas a `test()`) distribuidos en **22 archivos**:

| Archivo                                | Foco                                            |
| -------------------------------------- | ----------------------------------------------- |
| `alu-instructions.test.ts`             | ADD/ADC/SUB/SBB/lógicas e INR/DCR.              |
| `alu-events.test.ts`                   | Eventos `alu` observables y ejemplo `alu-flags`. |
| `observable-step.test.ts`              | Contrato de `executeObservedStep`: orden de CALL/RET y fallo que no contamina el paso siguiente. |
| `io-events.test.ts`                    | Eventos `io-write` de OUT y salida de `hello`.  |
| `tracing.test.ts`                      | `setTracing` escribe o silencia la traza por stderr. |
| `extended-alu-instructions.test.ts`    | Inmediatos (ADI/SUI/ANI/...).                   |
| `alu-program.integration.test.ts`      | Programa ALU completo.                          |
| `transfer-instructions.test.ts`        | MOV/MVI/LXI.                                    |
| `jump-instructions.test.ts`            | JMP/Jcc.                                        |
| `jump-program.integration.test.ts`     | Programa con JZ/JNZ.                            |
| `subroutine-instructions.test.ts`      | CALL/RET/Ccc/Rcc/RST.                           |
| `stack-instructions.test.ts`           | PUSH/POP.                                       |
| `stack-subroutine.integration.test.ts` | Stack + subrutinas integradas.                  |
| `memory-pair-instructions.test.ts`     | INX/DCX/DAD/XCHG/LDA/STA/LHLD/SHLD.             |
| `rotate-conditional-psw.test.ts`       | RLC/RRC/RAL/RAR/STC/CMC + PSW.                  |
| `io-instructions.test.ts`              | IN/OUT.                                         |
| `pc-start-address.test.ts`             | Punto de entrada configurable.                  |
| `unconnected-port.test.ts`             | Manejo de puertos no conectados.                |
| `unsupported-opcode.test.ts`           | Error claro en opcodes indocumentados.          |
| `capture-device.test.ts`               | Acumulación de salida en `CaptureDevice`.       |
| `disassemble.test.ts`                  | Mnemónicos/longitudes y `null` en indocumentados. |
| `diagnostic-computer.test.ts`          | Harness `CpuDiagComputer`: `OUT 0`, BDOS por `OUT 1`, `IN` = 0. |

---

## Pila tecnológica

- **TypeScript 5.6** — tipado estricto.
- **Node.js ≥ 20** — runtime y test runner (`node:test`).
- **pnpm 11.3.0** — gestor de paquetes (el `lockfileVersion: '9.0'` es el formato del lockfile, no la versión de pnpm).
- **ts-node + nodemon** — desarrollo.
- **ESLint + Prettier** — estilo y formato.
- **Sin dependencias de producción** — solo módulos nativos de Node.

---

## Roadmap y limitaciones

### Implementado

- Set de instrucciones oficial 8080 completo (244 opcodes).
- Memoria 64 KB, bus I/O, devices.
- Carga de binarios `.COM`.
- Stub CP/M BDOS (funciones 2 y 9).

### No implementado (futuro)

- **Interrupciones reales**: `DI`/`EI` están implementados, pero únicamente activan/desactivan el flag `interruptsEnabled`; no se procesan solicitudes IRQ ni vectores. Necesario para Space Invaders y arcades de la era.
- **Opcodes indocumentados**: los 12 alias documentados arriba lanzan error.
- **Timing real**: cada instrucción devuelve sus `Ticks` pero el bucle no respeta tiempos. Útil para emuladores precisos a ciclo.
- **Periféricos avanzados**: no hay framebuffer, teclado, disco, sonido. La interfaz `Device` permite añadirlos.
- **BDOS completo**: solo funciones 2 y 9. No hay FCB, no hay sistema de archivos CP/M.

---

## Recursos

### Documentación oficial

- [Intel 8080 Assembly Language Programming Manual (1975)](https://archive.org/details/Intel_8080_Assembly_Language_Programming_Manual)
- [Intel 8080 Microcomputer Systems User's Manual](https://archive.org/details/bitsavers_intel80808emSep75_2073538)

### Tutoriales y referencias

- [emulator101.com](http://www.emulator101.com/) — Tutorial clásico de emulación 8080.
- [pastraiser.com - Intel 8080 Opcodes](https://pastraiser.com/cpu/i8080/i8080_opcodes.html) — Tabla visual de opcodes.
- [Wikipedia: Intel 8080](https://en.wikipedia.org/wiki/Intel_8080)

### ROMs de diagnóstico

- [Altair Clone — CPU Tests](https://altairclone.com/downloads/cpu_tests/)

---

## Licencia

Este proyecto está bajo licencia [MIT](LICENSE). Eres libre de usarlo, modificarlo y distribuirlo, incluso comercialmente, siempre que conserves el aviso de copyright.

---

> Hecho con fines didácticos. Si te resulta útil para aprender cómo funciona un CPU por dentro, ese era el plan.
