import { readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import process from 'node:process'

import { CpuDiagComputer } from './CpuDiagComputer'

/**
 * ROMs lentos: cada uno ejecuta ~2.900 millones de instrucciones (unos
 * 13 minutos con este emulador). No entran en la pasada por defecto; se
 * activan con `--long`.
 */
const LONG_ROMS = new Set(['8080EXER.COM', '8080EXM.COM'])

/** Tope por defecto de la pasada rápida: corta bucles infinitos en ~2 min. */
const DEFAULT_MAX_INSNS = 500_000_000

/** Tope por defecto con `--long` (los exercisers necesitan ~2.9e9). */
const LONG_MAX_INSNS = 5_000_000_000

/**
 * Número de instrucciones que ejecuta cada ROM en el emulador de
 * referencia (superzazu/8080 con el harness OUT 0 / OUT 1). Sirve para
 * detectar divergencias de control de flujo aunque el ROM "termine".
 */
const REFERENCE_INSTRUCTIONS: Record<string, number> = {
  '8080PRE.COM': 1_061,
  'TST8080.COM': 651,
  'CPUTEST.COM': 33_971_311,
  '8080EXER.COM': 2_919_043_197,
  '8080EXM.COM': 2_919_050_698
}

/**
 * Marcadores que indican que un ROM de diagnóstico ha fallado. Se busca la
 * primera línea (en orden de aparición) que case con cualquiera de ellos.
 */
const FAIL_PATTERNS = [
  /CPU FAILED/i,
  /ERROR COUNT/i,
  /\bERROR\b/i,
  /CRC ERROR/i,
  /TEST FAILED/i,
  /FAILED/i
]

/**
 * ROMs cuyo éxito se reconoce por un mensaje concreto. Para el resto basta
 * con que la CPU se detenga sin marcadores de fallo.
 */
const KNOWN_SUCCESS_MARKERS: Record<string, string> = {
  '8080PRE.COM': 'Preliminary tests complete',
  'TST8080.COM': 'CPU IS OPERATIONAL',
  'CPUTEST.COM': 'CPU TESTS OK',
  '8080EXER.COM': 'Tests complete',
  '8080EXM.COM': 'Tests complete'
}

type Result = 'PASS' | 'FAIL' | 'SKIP'

/** Error de línea de comandos: se traduce a exit 2 mostrando el uso. */
class UsageError extends Error {}

interface RunResult {
  output: string
  instructions: number
  elapsedMs: number
  halted: boolean
  capReached: boolean
  programCounter: number
  error?: string
}

interface TestResult {
  rom: string
  result: Result
  instructions: number
  reference: number | undefined
  elapsedMs: number
  detail: string
}

const usage = (stream: 'stdout' | 'stderr' = 'stdout') => {
  process[stream].write(`Uso: pnpm run conformance [--long] [--max-insns N]

Ejecuta los ROMs de diagnóstico de roms/*.COM y roms/*.com.

Opciones:
  --long          Incluye los exercisers lentos (8080EXER, 8080EXM:
                  ~2.900 millones de instrucciones cada uno).
  --max-insns N   Tope de instrucciones por ROM (0 = sin tope).
                  Por defecto ${DEFAULT_MAX_INSNS.toLocaleString('en-US')}
                  (${LONG_MAX_INSNS.toLocaleString('en-US')} con --long).
`)
}

interface Options {
  help: boolean
  long: boolean
  maxInstructions: number | undefined
}

const parseOptions = (args: string[]): Options => {
  let long = false
  let maxInstructions: number | undefined

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]

    if (arg === '--help' || arg === '-h') {
      return { help: true, long, maxInstructions }
    }

    if (arg === '--long') {
      long = true
      continue
    }

    if (arg === '--max-insns' || arg.startsWith('--max-insns=')) {
      const raw =
        arg === '--max-insns' ? args[++index] : arg.slice('--max-insns='.length)

      if (raw === undefined || !/^\d+$/.test(raw)) {
        throw new UsageError(
          `Valor inválido para --max-insns: ${raw ?? '(vacío)'}`
        )
      }

      const value = Number(raw)
      if (!Number.isSafeInteger(value)) {
        throw new UsageError(`Valor fuera de rango para --max-insns: ${raw}`)
      }

      maxInstructions = value
      continue
    }

    throw new UsageError(`Argumento desconocido: ${arg}`)
  }

  return { help: false, long, maxInstructions }
}

/** Lista los ROMs de `roms/` (sin recursión) ordenados por nombre. */
const findRoms = () => {
  let entries: string[]

  try {
    entries = readdirSync('roms')
  } catch {
    return []
  }

  return entries
    .filter((name) => /\.(?:COM|com)$/.test(name))
    .filter((name) => {
      try {
        return statSync(join('roms', name)).isFile()
      } catch {
        return false
      }
    })
    .sort((left, right) => left.localeCompare(right))
}

/**
 * Carga y ejecuta un ROM a mano (sin `executeProgram`) para poder contar las
 * instrucciones y cortar al alcanzar el tope.
 */
const runRom = (romPath: string, maxInstructions: number): RunResult => {
  const chunks: string[] = []
  const computer = new CpuDiagComputer(false, (char) => chunks.push(char))

  computer.loadProgramFromFile(romPath, 0x0100)
  computer.setStackPointer(0xf000)
  computer.setProgramCounter(0x0100)

  let instructions = 0
  let capReached = false
  let error: string | undefined
  const startedAt = process.hrtime.bigint()

  try {
    while (!computer.cpu.halted) {
      if (maxInstructions > 0 && instructions >= maxInstructions) {
        capReached = true
        break
      }

      computer.cpu.executeInstruction()
      instructions++
    }
  } catch (caught) {
    error = (caught as Error).message
  }

  const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000

  return {
    output: chunks.join(''),
    instructions,
    elapsedMs,
    halted: computer.cpu.halted,
    capReached,
    programCounter: computer.cpu.registers.programCounter,
    error
  }
}

const findFirstFailLine = (output: string) => {
  let firstIndex = -1

  for (const pattern of FAIL_PATTERNS) {
    const match = pattern.exec(output)
    if (match && (firstIndex === -1 || match.index < firstIndex)) {
      firstIndex = match.index
    }
  }

  if (firstIndex === -1) {
    return null
  }

  const lineStart = output.lastIndexOf('\n', firstIndex - 1) + 1
  const newlineAfter = output.indexOf('\n', firstIndex)
  const lineEnd = newlineAfter === -1 ? output.length : newlineAfter

  return output.slice(lineStart, lineEnd).trim()
}

const lastNonEmptyLine = (output: string) => {
  const lines = output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  return lines.length > 0 ? lines[lines.length - 1] : '(sin salida)'
}

const programCounterLabel = (run: RunResult) =>
  `PC=0x${(run.programCounter & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`

const classify = (romPath: string, run: RunResult): TestResult => {
  const rom = basename(romPath)
  const makeResult = (result: Result, detail: string): TestResult => ({
    rom,
    result,
    instructions: run.instructions,
    reference: REFERENCE_INSTRUCTIONS[rom],
    elapsedMs: run.elapsedMs,
    detail
  })

  if (run.error) {
    return makeResult('FAIL', `error: ${run.error}`)
  }

  if (run.capReached) {
    return makeResult(
      'FAIL',
      `instruction cap reached (${programCounterLabel(run)})`
    )
  }

  const failLine = findFirstFailLine(run.output)
  if (failLine) {
    return makeResult('FAIL', failLine)
  }

  if (!run.halted) {
    return makeResult('FAIL', `no halt (${programCounterLabel(run)})`)
  }

  const expectedMarker = KNOWN_SUCCESS_MARKERS[rom]
  if (expectedMarker) {
    if (run.output.includes(expectedMarker)) {
      return makeResult('PASS', expectedMarker)
    }

    return makeResult('FAIL', `falta marcador de éxito: ${expectedMarker}`)
  }

  return makeResult('PASS', lastNonEmptyLine(run.output))
}

const formatNumber = (value: number | undefined) =>
  value === undefined ? '-' : value.toLocaleString('en-US')

const formatDelta = (entry: TestResult) => {
  if (entry.reference === undefined) {
    return ''
  }

  const delta = entry.instructions - entry.reference
  if (delta === 0) {
    return ''
  }

  return ` (${delta > 0 ? '+' : ''}${delta.toLocaleString('en-US')})`
}

const formatTable = (results: TestResult[]) => {
  const headers = [
    'ROM',
    'RESULT',
    'INSTRUCCIONES',
    'REFERENCIA',
    'TIEMPO',
    'DETALLE'
  ]
  const rows = results.map((entry) => [
    entry.rom,
    entry.result,
    entry.instructions.toLocaleString('en-US') + formatDelta(entry),
    formatNumber(entry.reference),
    entry.elapsedMs > 0 ? `${(entry.elapsedMs / 1000).toFixed(2)}s` : '-',
    entry.detail
  ])

  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index].length))
  )

  const formatRow = (row: string[]) =>
    row
      .map((cell, index) => cell.padEnd(widths[index]))
      .join('  ')
      .trimEnd()

  const separator = widths.map((width) => '-'.repeat(width))

  return [
    formatRow(headers),
    formatRow(separator),
    ...rows.map((row) => formatRow(row))
  ].join('\n')
}

const main = () => {
  let options: Options

  try {
    options = parseOptions(process.argv.slice(2))
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n`)
      usage('stderr')
      process.exitCode = 2
      return
    }

    throw error
  }

  if (options.help) {
    usage()
    return
  }

  const maxInstructions =
    options.maxInstructions ??
    (options.long ? LONG_MAX_INSNS : DEFAULT_MAX_INSNS)
  const allRoms = findRoms()

  if (allRoms.length === 0) {
    process.stdout.write('conformance: no hay ROMs, saltando\n')
    return
  }

  const skipped = options.long
    ? []
    : allRoms.filter((rom) => LONG_ROMS.has(rom))
  const roms = allRoms.filter((rom) => options.long || !LONG_ROMS.has(rom))

  const capLabel =
    maxInstructions === 0
      ? 'sin tope'
      : `${maxInstructions.toLocaleString('en-US')} instrucciones`

  process.stdout.write(
    `\n[Intel8080] Conformance: ${roms.length} ROM(s), tope ${capLabel}\n`
  )
  if (skipped.length > 0) {
    process.stdout.write(
      `[Intel8080] Omitidos por lentos (usa --long): ${skipped.join(', ')}\n`
    )
  }
  process.stdout.write('\n')

  const results: TestResult[] = []

  for (const rom of roms) {
    process.stderr.write(`Ejecutando ${rom} ...\n`)
    const romPath = join('roms', rom)
    const run = runRom(romPath, maxInstructions)
    results.push(classify(romPath, run))
  }

  const passed = results.filter((entry) => entry.result === 'PASS').length
  const failed = results.filter((entry) => entry.result === 'FAIL').length

  process.stdout.write(`\n${formatTable(results)}\n`)
  process.stdout.write(`\nResumen: ${passed} PASS, ${failed} FAIL\n`)

  process.exitCode = failed > 0 ? 1 : 0
}

main()
