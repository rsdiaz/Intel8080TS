import { readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import process from 'node:process'

import { CpuDiagComputer } from './CpuDiagComputer'

const DEFAULT_MAX_INSNS = 2_000_000_000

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
 * ROMs conocidos cuyo éxito se reconoce por un mensaje concreto. Para el
 * resto basta con que la CPU se detenga sin marcadores de fallo.
 */
const KNOWN_SUCCESS_MARKERS: Record<string, string> = {
  '8080PRE.COM': 'Preliminary tests complete',
  'TST8080.COM': 'CPU IS OPERATIONAL'
}

type Result = 'PASS' | 'FAIL'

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
  elapsedMs: number
  detail: string
}

const usage = (stream: 'stdout' | 'stderr' = 'stdout') => {
  process[stream].write(`Uso: pnpm run conformance [--max-insns N]

Ejecuta todos los ROMs de diagnóstico de roms/*.COM y roms/*.com.

Opciones:
  --max-insns N   Tope de instrucciones por ROM (0 = sin tope).
                  Por defecto ${DEFAULT_MAX_INSNS.toLocaleString('en-US')}.
`)
}

interface Options {
  help: boolean
  maxInstructions: number
}

const parseMaxInstructions = (args: string[]): Options => {
  let maxInstructions = DEFAULT_MAX_INSNS

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]

    if (arg === '--help' || arg === '-h') {
      return { help: true, maxInstructions }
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

  return { help: false, maxInstructions }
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

      computer.cpu.executeNextInstruction()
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

const formatTable = (results: TestResult[]) => {
  const headers = ['ROM', 'RESULT', 'INSTRUCCIONES', 'TIEMPO', 'DETALLE']
  const rows = results.map((entry) => [
    entry.rom,
    entry.result,
    entry.instructions.toLocaleString('en-US'),
    `${(entry.elapsedMs / 1000).toFixed(2)}s`,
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
    options = parseMaxInstructions(process.argv.slice(2))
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

  const { maxInstructions } = options
  const roms = findRoms()

  if (roms.length === 0) {
    process.stdout.write('conformance: no hay ROMs, saltando\n')
    return
  }

  const capLabel =
    maxInstructions === 0
      ? 'sin tope'
      : `${maxInstructions.toLocaleString('en-US')} instrucciones`

  process.stdout.write(
    `\n[Intel8080] Conformance: ${roms.length} ROM(s), tope ${capLabel}\n\n`
  )

  const results: TestResult[] = []

  for (const rom of roms) {
    process.stderr.write(`Ejecutando ${rom} ...\n`)
    const romPath = join('roms', rom)
    const run = runRom(romPath, maxInstructions)
    results.push(classify(romPath, run))
  }

  const passed = results.filter((entry) => entry.result === 'PASS').length
  const failed = results.length - passed

  process.stdout.write(`\n${formatTable(results)}\n`)
  process.stdout.write(`\nResumen: ${passed} PASS, ${failed} FAIL\n`)

  process.exitCode = failed > 0 ? 1 : 0
}

main()
