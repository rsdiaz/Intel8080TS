import assert from 'node:assert/strict'
import test from 'node:test'

import { Bus } from '../src/core/Bus'
import { Flag, Intel8080 } from '../src/core/Intel8080'

const runSingleInstruction = (
  cpu: Intel8080,
  bus: Bus,
  opcode: number,
  operand?: number
) => {
  const startAddress = 0x2000
  bus.writeRam(opcode, startAddress)
  if (typeof operand === 'number') {
    bus.writeRam(operand, startAddress + 1)
  }
  cpu.registers.programCounter = startAddress
  cpu.executeNextInstruction()
}

const isFlagSet = (cpu: Intel8080, flag: Flag) =>
  (cpu.flags & (1 << flag)) !== 0

test('ADD updates accumulator and flags correctly', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x8f
  cpu.registers.B = 0x81

  runSingleInstruction(cpu, bus, 0x80)

  assert.equal(cpu.registers.A, 0x10)
  assert.equal(isFlagSet(cpu, Flag.C), true)
  assert.equal(isFlagSet(cpu, Flag.A), true)
  assert.equal(isFlagSet(cpu, Flag.Z), false)
  assert.equal(isFlagSet(cpu, Flag.S), false)
  assert.equal(isFlagSet(cpu, Flag.P), false)
})

test('SUB updates accumulator and flags correctly', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x10
  cpu.registers.C = 0x11

  runSingleInstruction(cpu, bus, 0x91)

  assert.equal(cpu.registers.A, 0xff)
  assert.equal(isFlagSet(cpu, Flag.C), true)
  assert.equal(isFlagSet(cpu, Flag.A), false)
  assert.equal(isFlagSet(cpu, Flag.Z), false)
  assert.equal(isFlagSet(cpu, Flag.S), true)
  assert.equal(isFlagSet(cpu, Flag.P), true)
})

test('INR updates ZSP and AC but preserves carry', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.B = 0xff
  cpu.flags |= 1 << Flag.C

  runSingleInstruction(cpu, bus, 0x04)

  assert.equal(cpu.registers.B, 0x00)
  assert.equal(isFlagSet(cpu, Flag.C), true)
  assert.equal(isFlagSet(cpu, Flag.Z), true)
  assert.equal(isFlagSet(cpu, Flag.S), false)
  assert.equal(isFlagSet(cpu, Flag.P), true)
  assert.equal(isFlagSet(cpu, Flag.A), true)
})

test('DCR updates ZSP and AC but preserves carry', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.D = 0x00
  cpu.flags |= 1 << Flag.C

  runSingleInstruction(cpu, bus, 0x15)

  assert.equal(cpu.registers.D, 0xff)
  assert.equal(isFlagSet(cpu, Flag.C), true)
  assert.equal(isFlagSet(cpu, Flag.Z), false)
  assert.equal(isFlagSet(cpu, Flag.S), true)
  assert.equal(isFlagSet(cpu, Flag.P), true)
  assert.equal(isFlagSet(cpu, Flag.A), false)
})

test('DCR B from 0x02 to 0x01 sets AC and produces flags 0x12', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.B = 0x02

  runSingleInstruction(cpu, bus, 0x05)

  assert.equal(cpu.registers.B, 0x01)
  assert.equal(isFlagSet(cpu, Flag.A), true)
  // Z=0, S=0, AC=1, P=0 (0x01 tiene paridad impar), bit1 fijo a 1.
  assert.equal(cpu.flags & 0xff, 0x12)
})

test('DCR B from 0x01 to 0x00 sets AC and produces flags 0x56', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.B = 0x01

  runSingleInstruction(cpu, bus, 0x05)

  assert.equal(cpu.registers.B, 0x00)
  assert.equal(isFlagSet(cpu, Flag.A), true)
  // Z=1, S=0, AC=1, P=1 (0x00 tiene paridad par), bit1 fijo a 1.
  assert.equal(cpu.flags & 0xff, 0x56)
})

test('SUB B sets AC using adder carry-out when 0x02 - 0x01', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x02
  cpu.registers.B = 0x01

  runSingleInstruction(cpu, bus, 0x90)

  assert.equal(cpu.registers.A, 0x01)
  assert.equal(isFlagSet(cpu, Flag.A), true)
})

test('SUB nibble borrow and adder AC differ for 0x10 - 0x01', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x10
  cpu.registers.B = 0x01

  runSingleInstruction(cpu, bus, 0x90)

  assert.equal(cpu.registers.A, 0x0f)
  // Adder: 0x0 + 0xE + 1 = 0xF, sin carry-out del bit 3.
  assert.equal(isFlagSet(cpu, Flag.A), false)
})

test('SUB nibble borrow and adder AC differ for 0x11 - 0x01', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x11
  cpu.registers.B = 0x01

  runSingleInstruction(cpu, bus, 0x90)

  assert.equal(cpu.registers.A, 0x10)
  // Adder: 0x1 + 0xE + 1 = 0x10 > 0xF, con carry-out del bit 3.
  assert.equal(isFlagSet(cpu, Flag.A), true)
})

test('ANA sets AC from bit 3 of either operand (not always)', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x00
  cpu.registers.B = 0x00

  runSingleInstruction(cpu, bus, 0xa0)

  assert.equal(cpu.registers.A, 0x00)
  assert.equal(isFlagSet(cpu, Flag.Z), true)
  assert.equal(isFlagSet(cpu, Flag.A), false)

  cpu.registers.A = 0x08
  cpu.registers.B = 0x00
  cpu.registers.programCounter = 0x2000
  cpu.executeNextInstruction()

  // (0x08 | 0x00) tiene el bit 3 a 1 → AC.
  assert.equal(cpu.registers.A, 0x00)
  assert.equal(isFlagSet(cpu, Flag.A), true)
})

test('ANI computes AC from accumulator OR immediate', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x10
  runSingleInstruction(cpu, bus, 0xe6, 0x10)

  assert.equal(cpu.registers.A, 0x10)
  // (0x10 | 0x10) = 0x10: bit 3 a 0 → AC limpio.
  assert.equal(isFlagSet(cpu, Flag.A), false)
})

test('DAA carries the low nibble into AC and the high nibble into CY', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x9a
  cpu.flags = 0x02

  runSingleInstruction(cpu, bus, 0x27)

  // 0x9A: +0x06 por el nibble bajo y +0x60 porque el valor > 0x99.
  assert.equal(cpu.registers.A, 0x00)
  assert.equal(isFlagSet(cpu, Flag.C), true)
  assert.equal(isFlagSet(cpu, Flag.A), true)
  assert.equal(isFlagSet(cpu, Flag.Z), true)
})

test('DAA with AC does not set AC again if the low add does not carry', () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)

  cpu.registers.A = 0x15
  cpu.flags = 0x02 | (1 << Flag.A)

  runSingleInstruction(cpu, bus, 0x27)

  assert.equal(cpu.registers.A, 0x1b)
  assert.equal(isFlagSet(cpu, Flag.A), false)
  assert.equal(isFlagSet(cpu, Flag.C), false)
})
