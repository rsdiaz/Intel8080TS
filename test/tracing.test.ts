import assert from 'node:assert/strict'
import test from 'node:test'

import { CpuDiagComputer } from '../src/CpuDiagComputer'

const program = [0x00, 0x3e, 0x41, 0xd3, 0x00]

const loadProgram = (computer: CpuDiagComputer) => {
  computer.loadProgram(program, 0x0100)
  computer.setStackPointer(0xf000)
  computer.setProgramCounter(0x0100)
}

test('setTracing(true) writes instruction traces to stderr', (t) => {
  const write = t.mock.method(process.stderr, 'write', () => true)

  const computer = new CpuDiagComputer(false)
  loadProgram(computer)
  computer.cpu.setTracing(true)
  computer.executeProgram()

  const captured = write.mock.calls
    .map((call) => String(call.arguments[0]))
    .join('')

  assert.match(captured, /0x0100/)
  assert.match(captured, /0x0103/)
})

test('setTracing(false) disables instruction tracing', (t) => {
  const write = t.mock.method(process.stderr, 'write', () => true)

  const computer = new CpuDiagComputer(false)
  loadProgram(computer)
  computer.cpu.setTracing(true)
  computer.cpu.setTracing(false)
  computer.executeProgram()

  assert.equal(write.mock.callCount(), 0)
})
