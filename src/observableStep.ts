import { CpuEvent, Intel8080 } from './core/Intel8080'

/**
 * Ejecuta la instrucción apuntada por PC capturando sus accesos en
 * `events`, que pertenece al llamador.
 *
 * El observador se instala justo antes y se retira en `finally`: si la
 * instrucción lanza (por ejemplo, un opcode no soportado), el siguiente
 * paso normal no hereda la captura. La ejecución y la captura son la
 * misma operación; no hay una segunda pasada.
 */
export function executeObservedStep(cpu: Intel8080, events: CpuEvent[]) {
  cpu.setInstructionObserver((event) => events.push(event))
  try {
    return cpu.executeNextInstruction()
  } finally {
    cpu.setInstructionObserver(null)
  }
}
