import assert from 'node:assert/strict'
import test from 'node:test'

import { Bus } from '../src/core/Bus'
import { CpuEvent, Flag, Intel8080 } from '../src/core/Intel8080'
import { Computer } from '../src/core/Computer'
import { examples } from '../src/examples/data'

const connectCpu = () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)
  return { cpu, bus }
}

const aluEvents = (events: CpuEvent[]) =>
  events.filter(
    (event): event is Extract<CpuEvent, { kind: 'alu' }> => event.kind === 'alu'
  )

const isFlagSet = (cpu: Intel8080, flag: Flag) =>
  (cpu.flags & (1 << flag)) !== 0

const setFlag = (cpu: Intel8080, flag: Flag, value: boolean) => {
  if (value) {
    cpu.flags |= 1 << flag
  } else {
    cpu.flags &= ~(1 << flag)
  }
}

test('ADD emite un evento alu con los operandos reales y el resultado', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0x80, 0x2000)
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x0f
  cpu.registers.B = 0x01

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(events), [
    {
      kind: 'alu',
      operation: 'ADD',
      left: 0x0f,
      right: 0x01,
      carryIn: 0,
      result: 0x10
    }
  ])
  assert.equal(cpu.registers.A, 0x10)
  // 0x0F + 0x01 desborda el nibble bajo, no el byte.
  assert.equal(isFlagSet(cpu, Flag.A), true)
  assert.equal(isFlagSet(cpu, Flag.C), false)
})

test('ADC lleva carryIn 0 cuando CY=0 y 1 cuando CY=1', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0x88, 0x2000)
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x0f
  cpu.registers.B = 0x01

  setFlag(cpu, Flag.C, false)
  const withoutCarry: CpuEvent[] = []
  cpu.setInstructionObserver((event) => withoutCarry.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(withoutCarry)[0], {
    kind: 'alu',
    operation: 'ADC',
    left: 0x0f,
    right: 0x01,
    carryIn: 0,
    result: 0x10
  })

  // La primera ADC dejó CY=0; ahora forzamos CY=1 y repetimos.
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x0f
  cpu.registers.B = 0x01
  setFlag(cpu, Flag.C, true)
  const withCarry: CpuEvent[] = []
  cpu.setInstructionObserver((event) => withCarry.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(withCarry)[0], {
    kind: 'alu',
    operation: 'ADC',
    left: 0x0f,
    right: 0x01,
    carryIn: 1,
    result: 0x11
  })
})

test('ACI lleva carryIn 0 cuando CY=0 y 1 cuando CY=1', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0xce, 0x2000)
  bus.writeRam(0x01, 0x2001)
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x0f

  setFlag(cpu, Flag.C, false)
  const withoutCarry: CpuEvent[] = []
  cpu.setInstructionObserver((event) => withoutCarry.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(withoutCarry)[0], {
    kind: 'alu',
    operation: 'ACI',
    left: 0x0f,
    right: 0x01,
    carryIn: 0,
    result: 0x10
  })

  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x0f
  setFlag(cpu, Flag.C, true)
  const withCarry: CpuEvent[] = []
  cpu.setInstructionObserver((event) => withCarry.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(withCarry)[0], {
    kind: 'alu',
    operation: 'ACI',
    left: 0x0f,
    right: 0x01,
    carryIn: 1,
    result: 0x11
  })
})

test('DAA emite operation DAA con left=0x11 y result=0x17 tras ADI 0x08', () => {
  const { cpu, bus } = connectCpu()
  // ADI 0x08 ; DAA
  bus.writeRam(0xc6, 0x2000)
  bus.writeRam(0x08, 0x2001)
  bus.writeRam(0x27, 0x2002)
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x09

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.executeNextInstruction()
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(events), [
    {
      kind: 'alu',
      operation: 'ADI',
      left: 0x09,
      right: 0x08,
      carryIn: 0,
      result: 0x11
    },
    {
      kind: 'alu',
      operation: 'DAA',
      left: 0x11,
      right: 0,
      carryIn: 0,
      result: 0x17
    }
  ])
  assert.equal(cpu.registers.A, 0x17)
})

test('sin observador no se emite ningún evento alu', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0x80, 0x2000)
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x0f
  cpu.registers.B = 0x01

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.setInstructionObserver(null)

  cpu.executeNextInstruction()

  assert.deepEqual(events, [])
  assert.equal(cpu.registers.A, 0x10)
})

test('el ejemplo alu-flags termina en HLT con A=0x17', () => {
  const def = examples.find((example) => example.name === 'alu-flags')
  assert.ok(def, 'el ejemplo alu-flags debe existir')

  const computer = new Computer()
  computer.loadProgram(def.bytes, 0x0100)
  computer.setStackPointer(0xf000)
  computer.executeProgram()

  assert.equal(computer.getRegisterValue('A'), 0x17)
  assert.equal(computer.getProgramCounter(), 0x0113)
})

test('ADI borra un CY que venía activo si el byte no desborda (paso 3 de alu-flags)', () => {
  const { cpu, bus } = connectCpu()

  // 0x80 + 0x80 desborda el byte: CY=1 y AC=0.
  bus.writeRam(0x80, 0x2000)
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x80
  cpu.registers.B = 0x80
  cpu.executeNextInstruction()
  assert.equal(isFlagSet(cpu, Flag.C), true)
  assert.equal(isFlagSet(cpu, Flag.A), false)

  // MVI A,0x09 no toca los flags: CY sigue activo al llegar al ADI.
  cpu.registers.A = 0x09
  assert.equal(isFlagSet(cpu, Flag.C), true)

  // ADI 0x08: 0x09 + 0x08 = 0x11 no desborda el byte, así que CY 1 → 0
  // mientras AC pasa a 1. La tarjeta no puede decir "CY sigue a 0".
  bus.writeRam(0xc6, 0x2001)
  bus.writeRam(0x08, 0x2002)
  cpu.registers.programCounter = 0x2001
  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(events), [
    {
      kind: 'alu',
      operation: 'ADI',
      left: 0x09,
      right: 0x08,
      carryIn: 0,
      result: 0x11
    }
  ])
  assert.equal(isFlagSet(cpu, Flag.A), true)
  assert.equal(isFlagSet(cpu, Flag.C), false)
})

test('ADD 0x8F + 0x81 desborda nibble bajo y byte: AC=1 y CY=1', () => {
  const { cpu, bus } = connectCpu()
  bus.writeRam(0x80, 0x2000)
  cpu.registers.programCounter = 0x2000
  cpu.registers.A = 0x8f
  cpu.registers.B = 0x81
  setFlag(cpu, Flag.A, false)
  setFlag(cpu, Flag.C, false)

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.executeNextInstruction()
  cpu.setInstructionObserver(null)

  assert.deepEqual(aluEvents(events), [
    {
      kind: 'alu',
      operation: 'ADD',
      left: 0x8f,
      right: 0x81,
      carryIn: 0,
      result: 0x10
    }
  ])
  // La rama "CY se activa" tampoco puede afirmar que AC quedó a 0.
  assert.equal(isFlagSet(cpu, Flag.A), true)
  assert.equal(isFlagSet(cpu, Flag.C), true)
})
