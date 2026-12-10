import assert from 'node:assert/strict'
import test from 'node:test'

import { CpuDiagComputer } from '../src/CpuDiagComputer'

const runProgram = (bytes: number[]) => {
  const output: string[] = []
  const computer = new CpuDiagComputer(false, (char) => output.push(char))

  computer.loadProgram(bytes, 0x0100)
  computer.setStackPointer(0xf000)
  computer.setProgramCounter(0x0100)
  computer.executeProgram()

  return { computer, output: output.join('') }
}

test('OUT 0 stops the emulator (no HLT needed)', () => {
  // MVI A, 0 ; OUT 0 ; MVI A, 1
  const { computer } = runProgram([0x3e, 0x00, 0xd3, 0x00, 0x3e, 0x01])

  assert.equal(computer.cpu.halted, true)
  assert.equal(computer.cpu.registers.A, 0x00)
})

test('jumping to 0x0000 (warm boot) stops the emulator', () => {
  const { computer } = runProgram([0xc3, 0x00, 0x00])

  assert.equal(computer.cpu.halted, true)
})

test('BDOS function 2 prints the character in E', () => {
  // MVI C, 2 ; MVI E, 'A' ; CALL 0x0005 ; OUT 0
  const { output } = runProgram([
    0x0e, 0x02, 0x1e, 0x41, 0xcd, 0x05, 0x00, 0xd3, 0x00
  ])

  assert.equal(output, 'A')
})

test('BDOS function 9 prints a $-terminated string at DE', () => {
  // MVI C, 9 ; LXI D, 0x0200 ; CALL 0x0005 ; OUT 0
  const bytes = [0x0e, 0x09, 0x11, 0x00, 0x02, 0xcd, 0x05, 0x00, 0xd3, 0x00]
  const message = Array.from('HOLA$', (char) => char.charCodeAt(0))

  const output: string[] = []
  const computer = new CpuDiagComputer(false, (char) => output.push(char))
  computer.loadProgram(bytes, 0x0100)
  computer.loadProgram(message, 0x0200)
  computer.setStackPointer(0xf000)
  computer.setProgramCounter(0x0100)
  computer.executeProgram()

  assert.equal(output.join(''), 'HOLA')
})

test('IN returns 0x00 on every port', () => {
  // IN 0x55 ; OUT 0
  const { computer } = runProgram([0xdb, 0x55, 0xd3, 0x00])

  assert.equal(computer.cpu.registers.A, 0x00)
})
