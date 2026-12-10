import { Computer } from './core/Computer'
import { DiagnosticDevice } from './DiagnosticDevice'

/**
 * Computador configurado para correr binarios .COM de CP/M tipo
 * "diagnóstico" (CPUDIAG.COM, TST8080.COM, CPUTEST.COM, 8080EXER.COM…).
 *
 * Replica el harness estándar de los tests del 8080:
 *  - El .COM se carga en 0x0100 (área de programa transitorio, TPA).
 *  - En 0x0000 hay `OUT 0`: si el programa salta al vector de warm boot,
 *    el test termina.
 *  - En 0x0005 hay `OUT 1 ; RET`: es la entrada BDOS de CP/M, que acaba
 *    en `DiagnosticDevice` (imprime según C/E/DE).
 *  - `IN` devuelve 0x00 en cualquier puerto.
 *
 * Este convenio es el que usan superzazu/8080 y el resto de harnesses de
 * referencia, así que los recuentos de instrucciones son comparables.
 */
export class CpuDiagComputer extends Computer {
  constructor(debug = false, bdosOutput?: (char: string) => void) {
    super(debug)

    const device = new DiagnosticDevice(this, bdosOutput)
    this.bus.connectDeviceToWritePort(0, device)
    this.bus.connectDeviceToWritePort(1, device)
    for (let port = 0; port < 256; port++) {
      this.bus.connectDeviceToReadPort(port, device)
    }

    // Vector de warm boot en 0x0000: OUT 0 (fin de test).
    this.bus.writeRam(0xd3, 0x0000)
    this.bus.writeRam(0x00, 0x0001)

    // Trampolín BDOS en 0x0005: OUT 1 ; RET
    this.bus.writeRam(0xd3, 0x0005)
    this.bus.writeRam(0x01, 0x0006)
    this.bus.writeRam(0xc9, 0x0007)
  }

  public runDiagnostic(
    romPath: string,
    loadAddress = 0x0100,
    stackPointer = 0xf000
  ) {
    this.loadProgramFromFile(romPath, loadAddress)
    this.setStackPointer(stackPointer)
    this.setProgramCounter(loadAddress)
    this.executeProgram()
  }
}
