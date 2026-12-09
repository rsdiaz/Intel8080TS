import process from 'node:process'

import { Computer } from './core/Computer'
import { Device } from './core/Device'

/**
 * Dispositivo de E/S para los ROMs de diagnóstico CP/M (CPUTEST, TST8080,
 * 8080EXER…). Sigue el convenio de los harnesses clásicos del 8080:
 *
 *  - `OUT 0`  : el programa ha terminado (señal de stop; no es HLT).
 *  - `OUT 1`  : consola/BDOS. El byte de función está en C:
 *               · C=2 → imprime el carácter de E.
 *               · C=9 → imprime la cadena apuntada por DE hasta '$'.
 *  - `IN`     : cualquier puerto devuelve 0x00 (no hay teclado ni sensores).
 *
 * Los ROMs llaman a `CALL 0x0005` (entrada BDOS de CP/M); `CpuDiagComputer`
 * parchea allí un `OUT 1 ; RET` para que la llamada acabe en este objeto.
 */
export class DiagnosticDevice implements Device {
  private output: (char: string) => void

  constructor(
    private computer: Computer,
    output?: (char: string) => void
  ) {
    this.output = output ?? ((char: string) => process.stdout.write(char))
  }

  read(): number {
    return 0x00
  }

  write(port: number): void {
    if (port === 0) {
      // Señal estándar de fin de test: el bucle de ejecución se detiene.
      this.computer.cpu.halted = true
      return
    }

    if (port === 1) {
      this.handleBdosCall()
    }
  }

  private handleBdosCall() {
    const functionCode = this.computer.getRegisterValue('C') & 0xff

    if (functionCode === 2) {
      const charCode = this.computer.getRegisterValue('E') & 0xff
      this.output(String.fromCharCode(charCode))
      return
    }

    if (functionCode === 9) {
      const highByte = this.computer.getRegisterValue('D') & 0xff
      const lowByte = this.computer.getRegisterValue('E') & 0xff
      let address = (highByte << 8) | lowByte

      for (let i = 0; i < 0x10000; i++) {
        const byte = this.computer.bus.readRam(address)
        if (byte === 0x24) {
          return
        }
        this.output(String.fromCharCode(byte))
        address = (address + 1) & 0xffff
      }
    }
  }
}
