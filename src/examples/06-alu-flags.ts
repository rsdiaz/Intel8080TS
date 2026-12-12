import process from 'node:process'

import { CpuEvent, Flag } from '../core/Intel8080'
import { ExampleComputer } from '../ExampleComputer'
import { executeObservedStep } from '../observableStep'

import { examples } from './data'

const def = examples.find((e) => e.name === 'alu-flags')!

const hex = (value: number) =>
  `0x${value.toString(16).toUpperCase().padStart(2, '0')}`

const isFlagSet = (flags: number, flag: Flag) => (flags & (1 << flag)) !== 0

/**
 * Una línea por paso de ALU. Los operandos y el resultado salen del evento
 * `alu`; CY y AC se leen de los flags reales de la CPU después del paso, no
 * se recalculan aquí. DAA no tiene operando: se muestra la entrada y la
 * salida del ajuste decimal.
 */
const formatStep = (
  event: Extract<CpuEvent, { kind: 'alu' }>,
  flags: number
) => {
  const expression =
    event.operation === 'DAA'
      ? `${hex(event.left)} -> ${hex(event.result)}`
      : `${hex(event.left)} + ${hex(event.right)} = ${hex(event.result)}`
  const cy = isFlagSet(flags, Flag.C) ? 1 : 0
  const ac = isFlagSet(flags, Flag.A) ? 1 : 0
  return `${event.operation.padEnd(5)}${expression.padEnd(21)}CY=${cy} AC=${ac}\n`
}

export default function runAluFlags({ trace }: { trace: boolean }) {
  const computer = new ExampleComputer(trace)
  computer.loadProgram(def.bytes, 0x0100)

  // El programa se ejecuta instrucción a instrucción para poder narrar los
  // cuatro pasos de ALU mientras ocurren, no al final.
  while (!computer.isHalted()) {
    const events: CpuEvent[] = []
    executeObservedStep(computer.cpu, events)
    for (const event of events) {
      if (event.kind === 'alu') {
        process.stdout.write(formatStep(event, computer.cpu.flags))
      }
    }
  }
}
