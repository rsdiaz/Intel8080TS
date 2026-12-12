import assert from 'node:assert/strict'
import test from 'node:test'

import { CaptureDevice } from '../src/CaptureDevice'
import { Bus } from '../src/core/Bus'
import { Device } from '../src/core/Device'
import { CpuEvent, Intel8080 } from '../src/core/Intel8080'
import { CpuDiagComputer } from '../src/CpuDiagComputer'
import { executeObservedStep } from '../src/observableStep'

class OutputDeviceSpy implements Device {
  public writes: Array<{ port: number; value: number }> = []

  read(): number {
    throw new Error('read should not be called for OutputDeviceSpy')
  }

  write(port: number, value: number): void {
    this.writes.push({ port, value })
  }
}

const connectCpu = () => {
  const cpu = new Intel8080()
  const bus = new Bus()
  cpu.connectBus(bus)
  bus.connectCPU(cpu)
  return { cpu, bus }
}

test('OUT 1 con A=0x41 emite el byte, el puerto y nada inventado', () => {
  const { cpu, bus } = connectCpu()
  const device = new OutputDeviceSpy()
  bus.connectDeviceToWritePort(0x01, device)
  bus.writeRam(0x3e, 0x0100) // MVI A, 0x41
  bus.writeRam(0x41, 0x0101)
  bus.writeRam(0xd3, 0x0102) // OUT 1
  bus.writeRam(0x01, 0x0103)
  cpu.registers.programCounter = 0x0100

  // El MVI solo prepara A; el evento de E/S debe salir en el OUT.
  executeObservedStep(cpu, [])
  const events: CpuEvent[] = []
  executeObservedStep(cpu, events)

  assert.deepEqual(events, [
    { kind: 'opcode-read', address: 0x0102, value: 0xd3 },
    { kind: 'operand-read', address: 0x0103, value: 0x01 },
    { kind: 'io-write', port: 0x01, value: 0x41 }
  ])
  assert.deepEqual(device.writes, [{ port: 0x01, value: 0x41 }])
})

test('hello hasta HLT entrega exactamente dos bytes y la consola queda en AB', () => {
  const console = new CaptureDevice()
  const computer = new CpuDiagComputer()
  // Mismo montaje que el servidor web: el puerto 1 va a la consola.
  computer.bus.connectDeviceToWritePort(0x01, console)
  computer.loadProgramFromFile('roms/examples/hello.com', 0x0100)
  computer.setStackPointer(0xf000)
  computer.setProgramCounter(0x0100)

  const events: CpuEvent[] = []
  while (!computer.cpu.halted) {
    executeObservedStep(computer.cpu, events)
  }

  const writes = events.filter(
    (event): event is Extract<CpuEvent, { kind: 'io-write' }> =>
      event.kind === 'io-write'
  )
  assert.deepEqual(writes, [
    { kind: 'io-write', port: 0x01, value: 0x41 },
    { kind: 'io-write', port: 0x01, value: 0x42 }
  ])
  assert.equal(console.output, 'AB')
})

test('sin observador el OUT no emite eventos pero sí escribe en el puerto', () => {
  const { cpu, bus } = connectCpu()
  const device = new OutputDeviceSpy()
  bus.connectDeviceToWritePort(0x01, device)
  bus.writeRam(0x3e, 0x0100) // MVI A, 0x41
  bus.writeRam(0x41, 0x0101)
  bus.writeRam(0xd3, 0x0102) // OUT 1
  bus.writeRam(0x01, 0x0103)
  cpu.registers.programCounter = 0x0100

  const events: CpuEvent[] = []
  cpu.setInstructionObserver((event) => events.push(event))
  cpu.setInstructionObserver(null)

  cpu.executeNextInstruction() // MVI
  cpu.executeNextInstruction() // OUT

  assert.deepEqual(events, [])
  assert.deepEqual(device.writes, [{ port: 0x01, value: 0x41 }])
})
