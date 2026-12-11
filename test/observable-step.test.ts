import assert from 'node:assert/strict'
import test from 'node:test'

import { Bus } from '../src/core/Bus'
import { CpuEvent, Intel8080 } from '../src/core/Intel8080'
import { CpuDiagComputer } from '../src/CpuDiagComputer'
import { executeObservedStep } from '../src/observableStep'

const connectCpu = () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)
  return { cpu, bus }
}

test('CALL emite fetch, operandos, escrituras de pila en orden alto→bajo y el salto', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0xcd, 0x0107)
  bus.writeRam(0x11, 0x0108)
  bus.writeRam(0x01, 0x0109)
  cpu.registers.programCounter = 0x0107
  cpu.registers.stackPointer = 0xf000

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(events, [
    { kind: 'opcode-read', address: 0x0107, value: 0xcd },
    { kind: 'operand-read', address: 0x0108, value: 0x11 },
    { kind: 'operand-read', address: 0x0109, value: 0x01 },
    {
      kind: 'stack-write',
      address: 0xefff,
      value: 0x01,
      stackPointer: 0xefff
    },
    {
      kind: 'stack-write',
      address: 0xeffe,
      value: 0x0a,
      stackPointer: 0xeffe
    },
    { kind: 'control-transfer', from: 0x0107, to: 0x0111 }
  ])

  assert.equal(cpu.registers.stackPointer, 0xeffe)
  assert.equal(cpu.registers.programCounter, 0x0111)
})

test('RET lee la pila de abajo arriba, sube SP y transfiere el control', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0xc9, 0x011a)
  bus.writeRam(0x0a, 0xeffe)
  bus.writeRam(0x01, 0xefff)
  cpu.registers.programCounter = 0x011a
  cpu.registers.stackPointer = 0xeffe

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(events, [
    { kind: 'opcode-read', address: 0x011a, value: 0xc9 },
    {
      kind: 'stack-read',
      address: 0xeffe,
      value: 0x0a,
      stackPointer: 0xefff
    },
    {
      kind: 'stack-read',
      address: 0xefff,
      value: 0x01,
      stackPointer: 0xf000
    },
    { kind: 'control-transfer', from: 0x011a, to: 0x010a }
  ])

  assert.equal(cpu.registers.stackPointer, 0xf000)
  assert.equal(cpu.registers.programCounter, 0x010a)
})

test('sin observador no se emite nada y el paso devuelve los mismos metadatos', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0x00, 0x0100)
  cpu.registers.programCounter = 0x0100

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.setInstructionObserver(null)

  const result = cpu.executeNextInstruction()

  assert.deepEqual(events, [])
  assert.deepEqual(result, {
    LastInstructionDisassembly: 'NOP',
    LastInstructionTicks: 4,
    LastInstructionAddress: 0x0100
  })
})

test('un opcode no soportado retira el observador y no contamina el paso siguiente', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0xdd, 0x2000)
  cpu.registers.programCounter = 0x2000

  const events: CpuEvent[] = []
  assert.throws(
    () => executeObservedStep(cpu, events),
    /Opcode no soportado: 0xDD en 0x2000/
  )

  // El fetch del opcode sí se observó antes de que la ejecución fallase.
  assert.deepEqual(events, [
    { kind: 'opcode-read', address: 0x2000, value: 0xdd }
  ])

  // Un paso normal posterior no añade eventos: el finally retiró el observer.
  bus.writeRam(0x00, 0x2000)
  cpu.registers.programCounter = 0x2000
  cpu.executeNextInstruction()
  assert.equal(events.length, 1)
})

const runFactorial = (visual: boolean) => {
  const computer = new CpuDiagComputer(false, () => {})
  computer.loadProgramFromFile('roms/examples/factorial.com', 0x0100)
  computer.setStackPointer(0xf000)
  computer.setProgramCounter(0x0100)

  const events: CpuEvent[] = []
  while (!computer.cpu.halted) {
    if (visual) {
      executeObservedStep(computer.cpu, events)
    } else {
      computer.cpu.executeInstruction()
    }
  }

  const stack: number[] = []
  for (let address = 0xef00; address <= 0xf000; address++) {
    stack.push(computer.bus.readRam(address))
  }

  return {
    registers: { ...computer.cpu.registers },
    flags: computer.cpu.flags,
    stack,
    events
  }
}

test('el paso visual no altera registros, flags ni la pila de factorial.com', () => {
  const normal = runFactorial(false)
  const visual = runFactorial(true)

  assert.equal(normal.events.length, 0)
  assert.ok(visual.events.length > 0)
  assert.deepEqual(visual.registers, normal.registers)
  assert.equal(visual.flags, normal.flags)
  assert.deepEqual(visual.stack, normal.stack)
})
