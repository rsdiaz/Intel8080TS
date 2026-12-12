import process from 'node:process'

import { Bus } from './Bus'

/**
 * Emulador del procesador Intel 8080 (1974).
 *
 * Arquitectura modelada:
 *  - 7 registros de 8 bits de propósito general: A (acumulador), B, C, D, E,
 *    H, L. Los pares BC, DE y HL pueden usarse como registros de 16 bits.
 *  - Registro M (pseudo-registro): referencia indirecta a memoria a través
 *    de HL. La CPU lo trata como un "registro" más en muchas instrucciones.
 *  - Registro PSW (Program Status Word): combina el acumulador con el byte
 *    de flags. Los flags son S, Z, A (auxiliary carry), P, C.
 *  - Stack Pointer (SP, 16 bits) y Program Counter (PC, 16 bits).
 *  - Bus de 16 bits de direcciones (64 KB) y 8 bits de datos.
 *  - Bus de I/O separado con 256 puertos (instrucciones IN/OUT).
 *
 * Modelo de ejecución:
 *  1. FETCH:   lee el byte apuntado por PC, incrementa PC.
 *  2. DECODE:  identifica la familia mediante máscaras de bits sobre el
 *              opcode (ver métodos `execute*Instruction`).
 *  3. EXECUTE: ejecuta la operación, actualiza registros y flags, y, si
 *              corresponde, lee operandos adicionales (1 ó 2 bytes).
 *
 * No se modelan ciclos máquina ni timing real: cada instrucción devuelve
 * la cantidad de "Ticks" que tomaría en hardware real, pero el bucle de
 * ejecución no la respeta.
 */

export enum Flag {
  /** Sign flag. */
  S = 7,

  /** Zero flag. */
  Z = 6,

  /** Auxiliary Carry flag (also called AC). */
  A = 4,

  /** Parity flag. */
  P = 2,

  /** Carry flag. */
  C = 0
}

class Register {
  /* Accumulator (register A) */
  public A = 0x0

  /* register B */
  public B = 0x0

  /* register C */
  public C = 0x0

  /* register D */
  public D = 0x0

  /* register E */
  public E = 0x0

  /* register H */
  public H = 0x0

  /* register L */
  public L = 0x0

  /* 16-bit stack pointer register */
  public stackPointer = 0xffff

  /* Program counter */
  public programCounter = 0
}

type RegisterOrMemoryName = 'B' | 'C' | 'D' | 'E' | 'H' | 'L' | 'M' | 'A'
type RegisterPairName = 'B' | 'D' | 'H' | 'SP'
type RegisterPairStackName = 'B' | 'D' | 'H' | 'PSW'

/**
 * Acceso observable durante la ejecución de **una** instrucción.
 *
 * Solo se emite si hay un observador instalado con
 * `setInstructionObserver`; sin observador la CPU no crea objetos ni
 * arrays para registrar nada.
 *
 *  - `opcode-read` / `operand-read`: bytes que la CPU busca como parte de
 *    la instrucción (el opcode y sus inmediatos/direcciones). `address` es
 *    la dirección leída y `value` el byte.
 *  - `stack-write` / `stack-read`: accesos a la pila. Además de `address` y
 *    `value` llevan `stackPointer`, el valor de SP **justo después** de ese
 *    acceso, para que quien dibuje el movimiento no tenga que deducirlo.
 *  - `control-transfer`: la CPU deja de avanzar secuencialmente y salta de
 *    `from` (dirección del opcode) a `to`. Cubre saltos, llamadas y
 *    retornos.
 *  - `alu`: una operación de la ALU. `left` es el acumulador antes,
 *    `right` el operando (0 en DAA, que no tiene), `carryIn` el acarreo o
 *    borrow de entrada (solo ADC/ACI/SBB/SBI) y `result` el acumulador
 *    después. En CMP la ALU resta pero no escribe A, así que `result`
 *    coincide con `left`. Los flags no viajan en el evento a propósito:
 *    quien dibuje ya recibe el estado real antes y después, y copiarlos
 *    aquí crearía dos fuentes que podrían desincronizarse.
 *  - `io-write`: la CPU ha entregado un byte a un puerto de salida. `port`
 *    es el número de puerto y `value` el byte del acumulador. El 8080 no
 *    sabe qué significa ese byte; el significado lo pone el dispositivo.
 *    Solo se emite después de que el bus acepte la escritura, para no
 *    narrar una entrega que falló.
 */
export type CpuEvent =
  | { kind: 'opcode-read'; address: number; value: number }
  | { kind: 'operand-read'; address: number; value: number }
  | {
      kind: 'stack-write'
      address: number
      value: number
      stackPointer: number
    }
  | {
      kind: 'stack-read'
      address: number
      value: number
      stackPointer: number
    }
  | { kind: 'control-transfer'; from: number; to: number }
  | {
      kind: 'alu'
      operation: string
      left: number
      right: number
      carryIn: number
      result: number
    }
  | { kind: 'io-write'; port: number; value: number }

export class Intel8080 {
  registers: Register
  flags: number
  halted = false
  interruptsEnabled = false
  bus!: Bus
  private debug: boolean
  private instructionObserver: ((event: CpuEvent) => void) | null = null

  constructor(debug = false) {
    this.registers = new Register()
    this.flags = 0x2
    this.halted = false
    this.debug = debug
  }

  /** Activa o desactiva la traza por stderr sin reconstruir la CPU (REPL y debugger web). */
  public setTracing(enabled: boolean) {
    this.debug = enabled
  }

  /** Indica si la traza por stderr está activa. Es la única fuente de verdad. */
  public get tracing(): boolean {
    return this.debug
  }

  /**
   * Instala (o retira, con `null`) el observador de accesos por
   * instrucción. Lo usa el paso visual del debugger: se pone justo antes
   * de ejecutar una instrucción y se retira en `finally`, para que un
   * fallo no deje la captura enganchada en pasos posteriores.
   *
   * Sin observador, la CPU no paga nada más que la comprobación a `null`.
   */
  public setInstructionObserver(observer: ((event: CpuEvent) => void) | null) {
    this.instructionObserver = observer
  }

  /**
   * Logs a message to the console if debug mode is enabled.
   */
  private log(message: string) {
    if (!this.debug) {
      return
    }
    process.stdout.write(`${message}\n`)
  }

  /**
   * The
   * @param bus The bus to connect to the CPU, allowing it to read and write memory and I/O ports.
   */
  public connectBus(bus: Bus) {
    this.bus = bus
  }

  private isFlagSet(flag: Flag) {
    return (this.flags & (1 << flag)) !== 0
  }

  private setFlag(flag: Flag, value: boolean) {
    if (value) {
      this.flags |= 1 << flag
      return
    }

    this.flags &= ~(1 << flag)
  }

  private hasEvenParity(value: number) {
    let bits = value & 0xff
    let setBitsCount = 0

    while (bits > 0) {
      setBitsCount += bits & 1
      bits >>= 1
    }

    return setBitsCount % 2 === 0
  }

  private updateZeroSignParityFlags(value: number) {
    const value8Bit = value & 0xff
    this.setFlag(Flag.Z, value8Bit === 0)
    this.setFlag(Flag.S, (value8Bit & 0x80) !== 0)
    this.setFlag(Flag.P, this.hasEvenParity(value8Bit))
  }

  /**
   * Construye el byte de flags (Program Status, parte baja del PSW)
   * con el layout oficial del 8080:
   *
   *   bit  7  6  5  4  3  2  1  0
   *        S  Z  0  A  0  P  1  C
   *
   * Los bits 5 y 3 están **siempre a 0**, y el bit 1 está **siempre a 1**.
   * Esto es importante porque cualquier programa que haga PUSH PSW + POP
   * PSW espera recuperar exactamente el mismo byte, incluidos esos bits
   * "ficticios". Si no respetamos esa convención, CPUDIAG falla.
   */
  private getFlagsByte() {
    let flagsByte = 0x02
    if (this.isFlagSet(Flag.C)) {
      flagsByte |= 1 << Flag.C
    }
    if (this.isFlagSet(Flag.P)) {
      flagsByte |= 1 << Flag.P
    }
    if (this.isFlagSet(Flag.A)) {
      flagsByte |= 1 << Flag.A
    }
    if (this.isFlagSet(Flag.Z)) {
      flagsByte |= 1 << Flag.Z
    }
    if (this.isFlagSet(Flag.S)) {
      flagsByte |= 1 << Flag.S
    }

    return flagsByte & 0xff
  }

  private setFlagsFromByte(flagsByte: number) {
    const normalizedFlags = flagsByte & 0xff
    this.flags = 0x02
    this.setFlag(Flag.C, (normalizedFlags & (1 << Flag.C)) !== 0)
    this.setFlag(Flag.P, (normalizedFlags & (1 << Flag.P)) !== 0)
    this.setFlag(Flag.A, (normalizedFlags & (1 << Flag.A)) !== 0)
    this.setFlag(Flag.Z, (normalizedFlags & (1 << Flag.Z)) !== 0)
    this.setFlag(Flag.S, (normalizedFlags & (1 << Flag.S)) !== 0)
  }

  /**
   * Calcula el resultado de una suma 8-bit y actualiza S, Z, A, P, C.
   *
   * El bit de auxiliary carry (A) se activa si hubo acarreo del nibble
   * bajo al nibble alto. Es necesario para que DAA ajuste correctamente
   * el resultado a BCD.
   */
  private applyAddFlags(accumulatorValue: number, value: number, carryIn = 0) {
    const result = accumulatorValue + value + carryIn
    const result8Bit = result & 0xff

    this.updateZeroSignParityFlags(result8Bit)
    this.setFlag(Flag.C, result > 0xff)
    this.setFlag(
      Flag.A,
      (accumulatorValue & 0x0f) + (value & 0x0f) + carryIn > 0x0f
    )

    return result8Bit
  }

  /**
   * Calcula el resultado de una resta 8-bit y actualiza S, Z, A, P, C.
   *
   * El 8080 no tiene un restador: resta con un adder en complemento a dos
   * (A + ~B + 1), y AC es el carry de salida del bit 3 de esa suma (el
   * nibble bajo del sustraendo se invierte). CY sigue siendo el "borrow"
   * real (el minuendo es menor que el sustraendo).
   */
  private applySubFlags(accumulatorValue: number, value: number, borrowIn = 0) {
    const result = accumulatorValue - value - borrowIn
    const result8Bit = result & 0xff

    this.updateZeroSignParityFlags(result8Bit)
    this.setFlag(Flag.C, accumulatorValue < value + borrowIn)
    this.setFlag(
      Flag.A,
      (accumulatorValue & 0x0f) + ((~value & 0x0f) + 1 - borrowIn) > 0x0f
    )

    return result8Bit
  }

  private applyLogicalFlags(result: number, auxiliaryCarry: boolean) {
    const result8Bit = result & 0xff
    this.updateZeroSignParityFlags(result8Bit)
    this.setFlag(Flag.C, false)
    this.setFlag(Flag.A, auxiliaryCarry)
    return result8Bit
  }

  /**
   * AND lógico (ANA/ANI). Además de S, Z, P y C (a 0), el 8080 pone AC
   * al OR del bit 3 de ambos operandos. ORA/XRA dejan AC a 0, así que
   * ANA necesita su propio helper.
   */
  private applyAndFlags(accumulatorValue: number, value: number) {
    const result = accumulatorValue & value
    this.updateZeroSignParityFlags(result)
    this.setFlag(Flag.C, false)
    this.setFlag(Flag.A, ((accumulatorValue | value) & 0x08) !== 0)
    return result & 0xff
  }

  /**
   * DAA: Decimal Adjust Accumulator.
   *
   * El 8080 no tiene aritmética BCD nativa: ADD/SUB trabajan en binario y
   * DAA "corrige" el acumulador tras la operación para que cada nibble sea
   * un dígito decimal válido (0-9).
   *
   * Reglas (Intel):
   *   1. Si el nibble bajo > 9 ó AC=1, se suma 0x06.
   *   2. Si el nibble alto > 9 (o el valor completo > 0x99) ó C=1, se suma
   *      0x60 y C queda a 1.
   *   3. S, Z y P se calculan sobre el resultado; AC refleja el acarreo del
   *      nibble bajo que produce la corrección.
   *
   * La corrección se calcula **antes** de aplicarla, con los nibbles
   * originales; por eso no hace falta reexaminar el acumulador a medias.
   */
  private decimalAdjust(accumulatorValue: number) {
    let correction = 0
    let carry = this.isFlagSet(Flag.C)
    const lowNibble = accumulatorValue & 0x0f

    if (lowNibble > 9 || this.isFlagSet(Flag.A)) {
      correction |= 0x06
    }

    if (accumulatorValue > 0x99 || this.isFlagSet(Flag.C)) {
      correction |= 0x60
      carry = true
    }

    const result = (accumulatorValue + correction) & 0xff
    this.setFlag(Flag.A, lowNibble + (correction & 0x0f) > 0x0f)
    this.setFlag(Flag.C, carry)
    this.updateZeroSignParityFlags(result)

    return result
  }

  /**
   * Tabla de condiciones del 8080. Cada instrucción condicional
   * (Jcc, Ccc, Rcc) codifica una de estas 8 condiciones en sus bits 5-3.
   *
   *   código  mnemónico  condición
   *   ------  ---------  --------------------------
   *     0       NZ       Not Zero  (Z = 0)
   *     1       Z        Zero      (Z = 1)
   *     2       NC       No Carry  (C = 0)
   *     3       C        Carry     (C = 1)
   *     4       PO       Parity Odd  (P = 0)
   *     5       PE       Parity Even (P = 1)
   *     6       P        Positive  (S = 0)
   *     7       M        Minus     (S = 1)
   */
  private evaluateCondition(conditionCode: number) {
    switch (conditionCode & 0x07) {
      case 0:
        return !this.isFlagSet(Flag.Z)
      case 1:
        return this.isFlagSet(Flag.Z)
      case 2:
        return !this.isFlagSet(Flag.C)
      case 3:
        return this.isFlagSet(Flag.C)
      case 4:
        return !this.isFlagSet(Flag.P)
      case 5:
        return this.isFlagSet(Flag.P)
      case 6:
        return !this.isFlagSet(Flag.S)
      default:
        return this.isFlagSet(Flag.S)
    }
  }

  /**
   * Lee el siguiente byte apuntado por PC y avanza el contador.
   *
   * `kind` distingue el byte de opcode de los operandos (inmediatos y
   * direcciones). La distinción solo importa para el observador; sin él
   * el camino es el de siempre: leer, incrementar y devolver.
   */
  private getNextByte(kind: 'opcode' | 'operand' = 'operand') {
    const nextByte = this.bus.readRam(this.registers.programCounter)
    this.registers.programCounter++

    if (this.instructionObserver !== null) {
      const address = (this.registers.programCounter - 1) & 0xffff
      this.instructionObserver(
        kind === 'opcode'
          ? { kind: 'opcode-read', address, value: nextByte }
          : { kind: 'operand-read', address, value: nextByte }
      )
    }

    return nextByte
  }

  private getNextWord() {
    const lowByte = this.getNextByte()
    const highByte = this.getNextByte()

    return (highByte << 8) | lowByte
  }

  private registerCodeMap: RegisterOrMemoryName[] = [
    'B',
    'C',
    'D',
    'E',
    'H',
    'L',
    'M',
    'A'
  ]

  private formatOpcodeKey(opcode: number) {
    return `0x${opcode.toString(16).toUpperCase().padStart(2, '0')}`
  }

  private getHLAddress() {
    return ((this.registers.H & 0xff) << 8) | (this.registers.L & 0xff)
  }

  private getRegisterNameByCode(registerCode: number) {
    return this.registerCodeMap[registerCode]
  }

  private readRegisterOrMemory(registerCode: number) {
    const registerName = this.getRegisterNameByCode(registerCode)
    if (registerName === 'M') {
      return this.bus.readRam(this.getHLAddress())
    }

    return this.registers[registerName]
  }

  private writeRegisterOrMemory(registerCode: number, value: number) {
    const registerName = this.getRegisterNameByCode(registerCode)
    const value8Bit = value & 0xff

    if (registerName === 'M') {
      this.bus.writeRam(value8Bit, this.getHLAddress())
      return
    }

    this.registers[registerName] = value8Bit
  }

  private setRegisterPair(pairName: RegisterPairName, value: number) {
    const value16Bit = value & 0xffff
    const lowByte = value16Bit & 0xff
    const highByte = (value16Bit >> 8) & 0xff

    if (pairName === 'B') {
      this.registers.B = highByte
      this.registers.C = lowByte
      return
    }

    if (pairName === 'D') {
      this.registers.D = highByte
      this.registers.E = lowByte
      return
    }

    if (pairName === 'H') {
      this.registers.H = highByte
      this.registers.L = lowByte
      return
    }

    this.registers.stackPointer = value16Bit
  }

  private getRegisterPairValue(pairName: RegisterPairStackName) {
    if (pairName === 'B') {
      return ((this.registers.B & 0xff) << 8) | (this.registers.C & 0xff)
    }

    if (pairName === 'D') {
      return ((this.registers.D & 0xff) << 8) | (this.registers.E & 0xff)
    }

    return ((this.registers.H & 0xff) << 8) | (this.registers.L & 0xff)
  }

  /**
   * Escribe una palabra de 16 bits en la pila.
   *
   * El 8080 empuja el byte **alto** primero: SP decrementa y escribe el
   * byte alto en SP-1; después repite con el bajo en SP-2. No es una
   * decisión del emulador, es el orden del push del chip: el byte bajo
   * queda en la dirección más baja y `readStackWord` puede leerlo primero
   * al hacer RET. Invertirlo no coincidiría con el hardware y rompería
   * cualquier programa que inspeccione la pila.
   */
  private writeStackWord(value: number) {
    const value16Bit = value & 0xffff
    const highByte = (value16Bit >> 8) & 0xff
    const lowByte = value16Bit & 0xff

    this.registers.stackPointer = (this.registers.stackPointer - 1) & 0xffff
    this.bus.writeRam(highByte, this.registers.stackPointer)
    this.emitStackWrite(
      this.registers.stackPointer,
      highByte,
      this.registers.stackPointer
    )

    this.registers.stackPointer = (this.registers.stackPointer - 1) & 0xffff
    this.bus.writeRam(lowByte, this.registers.stackPointer)
    this.emitStackWrite(
      this.registers.stackPointer,
      lowByte,
      this.registers.stackPointer
    )
  }

  private readStackWord() {
    const lowAddress = this.registers.stackPointer
    const lowByte = this.bus.readRam(lowAddress)
    this.registers.stackPointer = (this.registers.stackPointer + 1) & 0xffff
    this.emitStackRead(lowAddress, lowByte, this.registers.stackPointer)

    const highAddress = this.registers.stackPointer
    const highByte = this.bus.readRam(highAddress)
    this.registers.stackPointer = (this.registers.stackPointer + 1) & 0xffff
    this.emitStackRead(highAddress, highByte, this.registers.stackPointer)

    return ((highByte & 0xff) << 8) | (lowByte & 0xff)
  }

  private emitStackWrite(address: number, value: number, stackPointer: number) {
    if (this.instructionObserver !== null) {
      this.instructionObserver({
        kind: 'stack-write',
        address,
        value,
        stackPointer
      })
    }
  }

  private emitStackRead(address: number, value: number, stackPointer: number) {
    if (this.instructionObserver !== null) {
      this.instructionObserver({
        kind: 'stack-read',
        address,
        value,
        stackPointer
      })
    }
  }

  private emitControlTransfer(from: number, to: number) {
    if (this.instructionObserver !== null) {
      this.instructionObserver({ kind: 'control-transfer', from, to })
    }
  }

  /**
   * Emite la operación de ALU desde la misma rama que ya calculó el
   * resultado. Se llama con los valores reales (no se rehace la cuenta) y
   * solo cuando hay observador, igual que el resto de eventos.
   *
   * El mnemónico se pasa desde la rama porque es el único sitio que lo
   * conoce: los helpers de flags son compartidos por ADD/ADC/ADI/ACI y no
   * deben adivinar qué instrucción los invocó.
   */
  private emitAlu(
    operation: string,
    left: number,
    right: number,
    carryIn: number,
    result: number
  ) {
    if (this.instructionObserver !== null) {
      this.instructionObserver({
        kind: 'alu',
        operation,
        left: left & 0xff,
        right: right & 0xff,
        carryIn,
        result: result & 0xff
      })
    }
  }

  private executeTransferInstruction(opcode: number) {
    if (opcode >= 0x40 && opcode <= 0x7f && opcode !== 0x76) {
      const destRegisterCode = (opcode >> 3) & 0x07
      const srcRegisterCode = opcode & 0x07
      const value = this.readRegisterOrMemory(srcRegisterCode)
      this.writeRegisterOrMemory(destRegisterCode, value)

      const destRegisterName = this.getRegisterNameByCode(destRegisterCode)
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const ticks = destRegisterName === 'M' || srcRegisterName === 'M' ? 7 : 5

      return {
        Disassemble: `MOV ${destRegisterName}, ${srcRegisterName}`,
        Ticks: ticks
      }
    }

    if ((opcode & 0xc7) === 0x06) {
      const destRegisterCode = (opcode >> 3) & 0x07
      const destRegisterName = this.getRegisterNameByCode(destRegisterCode)
      const immediateValue = this.getNextByte()
      this.writeRegisterOrMemory(destRegisterCode, immediateValue)

      return {
        Disassemble: `MVI ${destRegisterName}, #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: destRegisterName === 'M' ? 10 : 7
      }
    }

    const lxiPairs: RegisterPairName[] = ['B', 'D', 'H', 'SP']
    if ((opcode & 0xcf) === 0x01) {
      const pairIndex = (opcode >> 4) & 0x03
      const pairName = lxiPairs[pairIndex]
      if (pairName) {
        const immediateWord = this.getNextWord()
        this.setRegisterPair(pairName, immediateWord)
        return {
          Disassemble: `LXI ${pairName}, #0x${immediateWord.toString(16).toUpperCase().padStart(4, '0')}`,
          Ticks: 10
        }
      }
    }

    return null
  }

  private executeAluInstruction(opcode: number) {
    if ((opcode & 0xf8) === 0x88) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const carryIn = this.isFlagSet(Flag.C) ? 1 : 0
      const left = this.registers.A
      this.registers.A = this.applyAddFlags(left, value, carryIn)
      this.emitAlu('ADC', left, value, carryIn, this.registers.A)

      return {
        Disassemble: `ADC ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xf8) === 0x80) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const left = this.registers.A
      this.registers.A = this.applyAddFlags(left, value)
      this.emitAlu('ADD', left, value, 0, this.registers.A)

      return {
        Disassemble: `ADD ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xf8) === 0x98) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const borrowIn = this.isFlagSet(Flag.C) ? 1 : 0
      const left = this.registers.A
      this.registers.A = this.applySubFlags(left, value, borrowIn)
      this.emitAlu('SBB', left, value, borrowIn, this.registers.A)

      return {
        Disassemble: `SBB ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xf8) === 0x90) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const left = this.registers.A
      this.registers.A = this.applySubFlags(left, value)
      this.emitAlu('SUB', left, value, 0, this.registers.A)

      return {
        Disassemble: `SUB ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xf8) === 0xa0) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const left = this.registers.A
      this.registers.A = this.applyAndFlags(left, value)
      this.emitAlu('ANA', left, value, 0, this.registers.A)

      return {
        Disassemble: `ANA ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xf8) === 0xa8) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const left = this.registers.A
      this.registers.A = this.applyLogicalFlags(left ^ value, false)
      this.emitAlu('XRA', left, value, 0, this.registers.A)

      return {
        Disassemble: `XRA ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xf8) === 0xb0) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const left = this.registers.A
      this.registers.A = this.applyLogicalFlags(left | value, false)
      this.emitAlu('ORA', left, value, 0, this.registers.A)

      return {
        Disassemble: `ORA ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xf8) === 0xb8) {
      const srcRegisterCode = opcode & 0x07
      const srcRegisterName = this.getRegisterNameByCode(srcRegisterCode)
      const value = this.readRegisterOrMemory(srcRegisterCode)
      const left = this.registers.A
      this.applySubFlags(left, value)
      this.emitAlu('CMP', left, value, 0, this.registers.A)

      return {
        Disassemble: `CMP ${srcRegisterName}`,
        Ticks: srcRegisterName === 'M' ? 7 : 4
      }
    }

    if ((opcode & 0xc7) === 0x04) {
      const targetRegisterCode = (opcode >> 3) & 0x07
      const targetRegisterName = this.getRegisterNameByCode(targetRegisterCode)
      const value = this.readRegisterOrMemory(targetRegisterCode)
      const result = (value + 1) & 0xff
      this.writeRegisterOrMemory(targetRegisterCode, result)

      this.updateZeroSignParityFlags(result)
      this.setFlag(Flag.A, (value & 0x0f) + 1 > 0x0f)

      return {
        Disassemble: `INR ${targetRegisterName}`,
        Ticks: targetRegisterName === 'M' ? 10 : 5
      }
    }

    if ((opcode & 0xc7) === 0x05) {
      const targetRegisterCode = (opcode >> 3) & 0x07
      const targetRegisterName = this.getRegisterNameByCode(targetRegisterCode)
      const value = this.readRegisterOrMemory(targetRegisterCode)
      const result = (value - 1) & 0xff
      this.writeRegisterOrMemory(targetRegisterCode, result)

      this.updateZeroSignParityFlags(result)
      // Decrementar es restar 1 con adder: AC = carry-out del nibble bajo.
      this.setFlag(Flag.A, (value & 0x0f) + 0x0f > 0x0f)

      return {
        Disassemble: `DCR ${targetRegisterName}`,
        Ticks: targetRegisterName === 'M' ? 10 : 5
      }
    }

    if (opcode === 0xc6) {
      const immediateValue = this.getNextByte()
      const left = this.registers.A
      this.registers.A = this.applyAddFlags(left, immediateValue)
      this.emitAlu('ADI', left, immediateValue, 0, this.registers.A)
      return {
        Disassemble: `ADI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    if (opcode === 0xce) {
      const immediateValue = this.getNextByte()
      const carryIn = this.isFlagSet(Flag.C) ? 1 : 0
      const left = this.registers.A
      this.registers.A = this.applyAddFlags(left, immediateValue, carryIn)
      this.emitAlu('ACI', left, immediateValue, carryIn, this.registers.A)
      return {
        Disassemble: `ACI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    if (opcode === 0xd6) {
      const immediateValue = this.getNextByte()
      const left = this.registers.A
      this.registers.A = this.applySubFlags(left, immediateValue)
      this.emitAlu('SUI', left, immediateValue, 0, this.registers.A)
      return {
        Disassemble: `SUI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    if (opcode === 0xde) {
      const immediateValue = this.getNextByte()
      const borrowIn = this.isFlagSet(Flag.C) ? 1 : 0
      const left = this.registers.A
      this.registers.A = this.applySubFlags(left, immediateValue, borrowIn)
      this.emitAlu('SBI', left, immediateValue, borrowIn, this.registers.A)
      return {
        Disassemble: `SBI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    if (opcode === 0xe6) {
      const immediateValue = this.getNextByte()
      const left = this.registers.A
      this.registers.A = this.applyAndFlags(left, immediateValue)
      this.emitAlu('ANI', left, immediateValue, 0, this.registers.A)
      return {
        Disassemble: `ANI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    if (opcode === 0xee) {
      const immediateValue = this.getNextByte()
      const left = this.registers.A
      this.registers.A = this.applyLogicalFlags(left ^ immediateValue, false)
      this.emitAlu('XRI', left, immediateValue, 0, this.registers.A)
      return {
        Disassemble: `XRI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    if (opcode === 0xf6) {
      const immediateValue = this.getNextByte()
      const left = this.registers.A
      this.registers.A = this.applyLogicalFlags(left | immediateValue, false)
      this.emitAlu('ORI', left, immediateValue, 0, this.registers.A)
      return {
        Disassemble: `ORI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    if (opcode === 0xfe) {
      const immediateValue = this.getNextByte()
      const left = this.registers.A
      this.applySubFlags(left, immediateValue)
      this.emitAlu('CPI', left, immediateValue, 0, this.registers.A)
      return {
        Disassemble: `CPI #0x${immediateValue.toString(16).padStart(2, '0')}`,
        Ticks: 7
      }
    }

    return null
  }

  private executeControlFlowInstruction(opcode: number, opcodeAddress: number) {
    if (opcode === 0xc3) {
      const address = this.getNextWord()
      this.registers.programCounter = address
      this.emitControlTransfer(opcodeAddress, address)
      return {
        Disassemble: `JMP 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 10
      }
    }

    if (opcode === 0xca) {
      const address = this.getNextWord()
      if (this.isFlagSet(Flag.Z)) {
        this.registers.programCounter = address
        this.emitControlTransfer(opcodeAddress, address)
      }
      return {
        Disassemble: `JZ 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 10
      }
    }

    if (opcode === 0xc2) {
      const address = this.getNextWord()
      if (!this.isFlagSet(Flag.Z)) {
        this.registers.programCounter = address
        this.emitControlTransfer(opcodeAddress, address)
      }
      return {
        Disassemble: `JNZ 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 10
      }
    }

    if ((opcode & 0xc7) === 0xc2) {
      const conditionCode = (opcode >> 3) & 0x07
      const jumpMnemonics = ['JNZ', 'JZ', 'JNC', 'JC', 'JPO', 'JPE', 'JP', 'JM']
      const address = this.getNextWord()
      if (this.evaluateCondition(conditionCode)) {
        this.registers.programCounter = address
        this.emitControlTransfer(opcodeAddress, address)
      }
      return {
        Disassemble: `${jumpMnemonics[conditionCode]} 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 10
      }
    }

    return null
  }

  private executeStackInstruction(opcode: number) {
    const pushPairs: RegisterPairStackName[] = ['B', 'D', 'H', 'PSW']
    if ((opcode & 0xcf) === 0xc5) {
      const pairIndex = (opcode >> 4) & 0x03
      const pairName = pushPairs[pairIndex]
      if (pairName) {
        const pairValue =
          pairName === 'PSW'
            ? ((this.registers.A & 0xff) << 8) | this.getFlagsByte()
            : this.getRegisterPairValue(pairName)
        this.writeStackWord(pairValue)
        return {
          Disassemble: `PUSH ${pairName}`,
          Ticks: 11
        }
      }
    }

    const popPairs: RegisterPairStackName[] = ['B', 'D', 'H', 'PSW']
    if ((opcode & 0xcf) === 0xc1) {
      const pairIndex = (opcode >> 4) & 0x03
      const pairName = popPairs[pairIndex]
      if (pairName) {
        const value = this.readStackWord()
        if (pairName === 'PSW') {
          this.registers.A = (value >> 8) & 0xff
          this.setFlagsFromByte(value & 0xff)
        } else {
          this.setRegisterPair(pairName, value)
        }
        return {
          Disassemble: `POP ${pairName}`,
          Ticks: 10
        }
      }
    }

    return null
  }

  private executeSubroutineInstruction(opcode: number, opcodeAddress: number) {
    if (opcode === 0xcd) {
      const targetAddress = this.getNextWord()
      const returnAddress = this.registers.programCounter
      this.writeStackWord(returnAddress)
      this.registers.programCounter = targetAddress
      this.emitControlTransfer(opcodeAddress, targetAddress)
      return {
        Disassemble: `CALL 0x${targetAddress.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 17
      }
    }

    if (opcode === 0xc9) {
      const returnAddress = this.readStackWord()
      this.registers.programCounter = returnAddress
      this.emitControlTransfer(opcodeAddress, returnAddress)
      return {
        Disassemble: 'RET',
        Ticks: 10
      }
    }

    if ((opcode & 0xc7) === 0xc4) {
      const conditionCode = (opcode >> 3) & 0x07
      const callMnemonics = ['CNZ', 'CZ', 'CNC', 'CC', 'CPO', 'CPE', 'CP', 'CM']
      const targetAddress = this.getNextWord()
      if (this.evaluateCondition(conditionCode)) {
        const returnAddress = this.registers.programCounter
        this.writeStackWord(returnAddress)
        this.registers.programCounter = targetAddress
        this.emitControlTransfer(opcodeAddress, targetAddress)
      }
      return {
        Disassemble: `${callMnemonics[conditionCode]} 0x${targetAddress.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 17
      }
    }

    if ((opcode & 0xc7) === 0xc0) {
      const conditionCode = (opcode >> 3) & 0x07
      const returnMnemonics = [
        'RNZ',
        'RZ',
        'RNC',
        'RC',
        'RPO',
        'RPE',
        'RP',
        'RM'
      ]
      if (this.evaluateCondition(conditionCode)) {
        const returnAddress = this.readStackWord()
        this.registers.programCounter = returnAddress
        this.emitControlTransfer(opcodeAddress, returnAddress)
      }
      return {
        Disassemble: returnMnemonics[conditionCode],
        Ticks: 11
      }
    }

    if ((opcode & 0xc7) === 0xc7) {
      const restartNumber = (opcode >> 3) & 0x07
      const targetAddress = restartNumber * 8
      this.writeStackWord(this.registers.programCounter)
      this.registers.programCounter = targetAddress
      this.emitControlTransfer(opcodeAddress, targetAddress)
      return {
        Disassemble: `RST ${restartNumber}`,
        Ticks: 11
      }
    }

    return null
  }

  private executeRotateInstruction(opcode: number) {
    if (opcode === 0x07) {
      const bit7 = (this.registers.A >> 7) & 1
      this.registers.A = ((this.registers.A << 1) | bit7) & 0xff
      this.setFlag(Flag.C, bit7 === 1)
      return {
        Disassemble: 'RLC',
        Ticks: 4
      }
    }

    if (opcode === 0x0f) {
      const bit0 = this.registers.A & 1
      this.registers.A = ((bit0 << 7) | (this.registers.A >> 1)) & 0xff
      this.setFlag(Flag.C, bit0 === 1)
      return {
        Disassemble: 'RRC',
        Ticks: 4
      }
    }

    if (opcode === 0x17) {
      const oldCarry = this.isFlagSet(Flag.C) ? 1 : 0
      const bit7 = (this.registers.A >> 7) & 1
      this.registers.A = ((this.registers.A << 1) | oldCarry) & 0xff
      this.setFlag(Flag.C, bit7 === 1)
      return {
        Disassemble: 'RAL',
        Ticks: 4
      }
    }

    if (opcode === 0x1f) {
      const oldCarry = this.isFlagSet(Flag.C) ? 1 : 0
      const bit0 = this.registers.A & 1
      this.registers.A = ((oldCarry << 7) | (this.registers.A >> 1)) & 0xff
      this.setFlag(Flag.C, bit0 === 1)
      return {
        Disassemble: 'RAR',
        Ticks: 4
      }
    }

    if (opcode === 0x37) {
      this.setFlag(Flag.C, true)
      return {
        Disassemble: 'STC',
        Ticks: 4
      }
    }

    if (opcode === 0x3f) {
      this.setFlag(Flag.C, !this.isFlagSet(Flag.C))
      return {
        Disassemble: 'CMC',
        Ticks: 4
      }
    }

    if (opcode === 0x2f) {
      this.registers.A = ~this.registers.A & 0xff
      return {
        Disassemble: 'CMA',
        Ticks: 4
      }
    }

    if (opcode === 0x27) {
      const left = this.registers.A
      this.registers.A = this.decimalAdjust(left)
      // DAA no tiene operando ni acarreo de entrada en el dato: la
      // corrección la decide AC/CY, que ya están en los flags reales.
      this.emitAlu('DAA', left, 0, 0, this.registers.A)
      return {
        Disassemble: 'DAA',
        Ticks: 4
      }
    }

    return null
  }

  private executeMemoryAndPairInstruction(
    opcode: number,
    opcodeAddress: number
  ) {
    if ((opcode & 0xcf) === 0x03) {
      const pairIndex = (opcode >> 4) & 0x03
      const pairs: RegisterPairName[] = ['B', 'D', 'H', 'SP']
      const pairName = pairs[pairIndex]
      const currentValue =
        pairName === 'SP'
          ? this.registers.stackPointer
          : pairName === 'B'
            ? ((this.registers.B & 0xff) << 8) | (this.registers.C & 0xff)
            : pairName === 'D'
              ? ((this.registers.D & 0xff) << 8) | (this.registers.E & 0xff)
              : ((this.registers.H & 0xff) << 8) | (this.registers.L & 0xff)
      const nextValue = (currentValue + 1) & 0xffff
      this.setRegisterPair(pairName, nextValue)
      return {
        Disassemble: `INX ${pairName}`,
        Ticks: 5
      }
    }

    if ((opcode & 0xcf) === 0x0b) {
      const pairIndex = (opcode >> 4) & 0x03
      const pairs: RegisterPairName[] = ['B', 'D', 'H', 'SP']
      const pairName = pairs[pairIndex]
      const currentValue =
        pairName === 'SP'
          ? this.registers.stackPointer
          : pairName === 'B'
            ? ((this.registers.B & 0xff) << 8) | (this.registers.C & 0xff)
            : pairName === 'D'
              ? ((this.registers.D & 0xff) << 8) | (this.registers.E & 0xff)
              : ((this.registers.H & 0xff) << 8) | (this.registers.L & 0xff)
      const nextValue = (currentValue - 1) & 0xffff
      this.setRegisterPair(pairName, nextValue)
      return {
        Disassemble: `DCX ${pairName}`,
        Ticks: 5
      }
    }

    if ((opcode & 0xcf) === 0x09) {
      const pairIndex = (opcode >> 4) & 0x03
      const pairs: RegisterPairName[] = ['B', 'D', 'H', 'SP']
      const pairName = pairs[pairIndex]
      const hlValue = this.getHLAddress()
      const sourceValue =
        pairName === 'SP'
          ? this.registers.stackPointer
          : pairName === 'B'
            ? ((this.registers.B & 0xff) << 8) | (this.registers.C & 0xff)
            : pairName === 'D'
              ? ((this.registers.D & 0xff) << 8) | (this.registers.E & 0xff)
              : ((this.registers.H & 0xff) << 8) | (this.registers.L & 0xff)
      const sum = hlValue + sourceValue
      this.setRegisterPair('H', sum)
      this.setFlag(Flag.C, sum > 0xffff)
      return {
        Disassemble: `DAD ${pairName}`,
        Ticks: 10
      }
    }

    if (opcode === 0xeb) {
      // XCHG: intercambia HL ↔ DE.
      // Útil porque la mayoría de las instrucciones de acceso indirecto
      // (LDAX, MOV M,r) usan HL; XCHG permite "rotar" DE a HL para
      // aprovechar esas instrucciones sin perder el contenido original.
      const oldD = this.registers.D
      const oldE = this.registers.E
      this.registers.D = this.registers.H
      this.registers.E = this.registers.L
      this.registers.H = oldD
      this.registers.L = oldE
      return {
        Disassemble: 'XCHG',
        Ticks: 4
      }
    }

    if (opcode === 0xe9) {
      this.registers.programCounter = this.getHLAddress()
      this.emitControlTransfer(opcodeAddress, this.registers.programCounter)
      return {
        Disassemble: 'PCHL',
        Ticks: 5
      }
    }

    if (opcode === 0xf9) {
      // SPHL: SP ← HL. Permite mover el stack a una zona arbitraria de
      // memoria sin necesidad de cargarlo con LXI SP (que ocupa 3 bytes).
      this.registers.stackPointer = this.getHLAddress()
      return {
        Disassemble: 'SPHL',
        Ticks: 5
      }
    }

    if (opcode === 0x3a) {
      const address = this.getNextWord()
      this.registers.A = this.bus.readRam(address)
      return {
        Disassemble: `LDA 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 13
      }
    }

    if (opcode === 0x32) {
      const address = this.getNextWord()
      this.bus.writeRam(this.registers.A, address)
      return {
        Disassemble: `STA 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 13
      }
    }

    if (opcode === 0x2a) {
      const address = this.getNextWord()
      const lowByte = this.bus.readRam(address)
      const highByte = this.bus.readRam((address + 1) & 0xffff)
      this.registers.L = lowByte
      this.registers.H = highByte
      return {
        Disassemble: `LHLD 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 16
      }
    }

    if (opcode === 0x22) {
      const address = this.getNextWord()
      this.bus.writeRam(this.registers.L, address)
      this.bus.writeRam(this.registers.H, (address + 1) & 0xffff)
      return {
        Disassemble: `SHLD 0x${address.toString(16).toUpperCase().padStart(4, '0')}`,
        Ticks: 16
      }
    }

    if (opcode === 0x0a) {
      const address =
        ((this.registers.B & 0xff) << 8) | (this.registers.C & 0xff)
      this.registers.A = this.bus.readRam(address)
      return {
        Disassemble: 'LDAX B',
        Ticks: 7
      }
    }

    if (opcode === 0x1a) {
      const address =
        ((this.registers.D & 0xff) << 8) | (this.registers.E & 0xff)
      this.registers.A = this.bus.readRam(address)
      return {
        Disassemble: 'LDAX D',
        Ticks: 7
      }
    }

    if (opcode === 0x02) {
      const address =
        ((this.registers.B & 0xff) << 8) | (this.registers.C & 0xff)
      this.bus.writeRam(this.registers.A, address)
      return {
        Disassemble: 'STAX B',
        Ticks: 7
      }
    }

    if (opcode === 0x12) {
      const address =
        ((this.registers.D & 0xff) << 8) | (this.registers.E & 0xff)
      this.bus.writeRam(this.registers.A, address)
      return {
        Disassemble: 'STAX D',
        Ticks: 7
      }
    }

    return null
  }

  private executeMiscInstruction(opcode: number) {
    if (opcode === 0x00) {
      return { Disassemble: 'NOP', Ticks: 4 }
    }

    if (opcode === 0x76) {
      return this.halt()
    }

    if (opcode === 0xd3) {
      return this.out(this.getNextByte())
    }

    if (opcode === 0xdb) {
      return this.in(this.getNextByte())
    }

    if (opcode === 0xf3) {
      this.interruptsEnabled = false
      return { Disassemble: 'DI', Ticks: 4 }
    }

    if (opcode === 0xfb) {
      this.interruptsEnabled = true
      return { Disassemble: 'EI', Ticks: 4 }
    }

    if (opcode === 0xe3) {
      // XTHL: intercambia HL con la palabra en el tope de la pila.
      // No usa los helpers de stack porque NO mueve el SP: solo permuta
      // los dos bytes del tope con H y L.
      const spLow = this.bus.readRam(this.registers.stackPointer)
      const spHigh = this.bus.readRam(
        (this.registers.stackPointer + 1) & 0xffff
      )
      this.bus.writeRam(this.registers.L, this.registers.stackPointer)
      this.bus.writeRam(
        this.registers.H,
        (this.registers.stackPointer + 1) & 0xffff
      )
      this.registers.L = spLow
      this.registers.H = spHigh
      return { Disassemble: 'XTHL', Ticks: 18 }
    }

    return null
  }

  in(port: number) {
    const value = this.bus.readDevice(port)
    this.registers.A = value & 0xff
    this.log(
      `Received ${String.fromCharCode(this.registers.A)} from device #${port}`
    )
    return {
      Disassemble: `IN $#${port.toString(16).padStart(2, '0')}`,
      Ticks: 10
    }
  }

  /**
   * Contents of the accumulator are sent to the output device with id
   * `deviceID`.
   *
   * @param {number} port Id of device to send to
   * @returns
   */
  out(port: number) {
    const value = this.registers.A & 0xff
    this.bus.writeDevice(port, value)
    // El observador va después de la escritura: si el bus no tiene
    // dispositivo y lanza, no se emite un evento de una entrega que no
    // ocurrió. Sin observador esto es solo una comprobación a null.
    this.instructionObserver?.({ kind: 'io-write', port, value })
    this.log(String.fromCharCode(this.registers.A) + ' sent to device #' + port)
    return {
      Disassemble: `OUT $#${port.toString(16).padStart(2, '0')}`,
      Ticks: 10
    }
  }

  halt() {
    this.halted = true
    return { Disassemble: 'HLT', Ticks: 7 }
  }

  /**
   * Devuelve la longitud en bytes de una instrucción 8080 dado su opcode.
   *
   * Las instrucciones del 8080 ocupan 1, 2 ó 3 bytes:
   *  - 1 byte: solo opcode (la mayoría).
   *  - 2 bytes: opcode + dato inmediato de 8 bits (MVI, ADI, IN, OUT, ...).
   *  - 3 bytes: opcode + dato/dirección inmediato de 16 bits (LXI, JMP,
   *    CALL, LDA, STA, LHLD, SHLD, saltos y llamadas condicionales).
   *
   * Útil para el modo trace y para que un disassembler pueda avanzar el
   * cursor sin ejecutar.
   */
  public static instructionLength(opcode: number): number {
    // 3 bytes
    if ((opcode & 0xcf) === 0x01) return 3 // LXI rp, d16
    if (opcode === 0x22 || opcode === 0x2a) return 3 // SHLD, LHLD
    if (opcode === 0x32 || opcode === 0x3a) return 3 // STA, LDA
    if (opcode === 0xc3 || opcode === 0xcd) return 3 // JMP, CALL
    if ((opcode & 0xc7) === 0xc2) return 3 // Jcc
    if ((opcode & 0xc7) === 0xc4) return 3 // Ccc

    // 2 bytes
    if ((opcode & 0xc7) === 0x06) return 2 // MVI r, d8
    if (opcode === 0xc6 || opcode === 0xce) return 2 // ADI, ACI
    if (opcode === 0xd6 || opcode === 0xde) return 2 // SUI, SBI
    if (opcode === 0xe6 || opcode === 0xee) return 2 // ANI, XRI
    if (opcode === 0xf6 || opcode === 0xfe) return 2 // ORI, CPI
    if (opcode === 0xd3 || opcode === 0xdb) return 2 // OUT, IN

    return 1
  }

  private hex8(value: number) {
    return (value & 0xff).toString(16).toUpperCase().padStart(2, '0')
  }

  private hex16(value: number) {
    return (value & 0xffff).toString(16).toUpperCase().padStart(4, '0')
  }

  /**
   * Devuelve una línea de trace estilo debugger con la forma:
   *
   *   0x0100  3E 41        MVI A, #0x41      A=41 BC=0000 DE=0000 HL=0000 SP=F000 [..A.C] (7t)
   *
   * Útil para el modo `--trace` y para el REPL.
   */
  public formatTraceLine(
    opcodeAddress: number,
    disassembly: string,
    ticks: number
  ): string {
    const opcode = this.bus.readRam(opcodeAddress)
    const length = Intel8080.instructionLength(opcode)

    const bytes: string[] = []
    for (let i = 0; i < length; i++) {
      bytes.push(this.hex8(this.bus.readRam((opcodeAddress + i) & 0xffff)))
    }

    const addrStr = `0x${this.hex16(opcodeAddress)}`
    const bytesStr = bytes.join(' ').padEnd(8)
    const mnemStr = disassembly.padEnd(18)

    const regs = [
      `A=${this.hex8(this.registers.A)}`,
      `BC=${this.hex8(this.registers.B)}${this.hex8(this.registers.C)}`,
      `DE=${this.hex8(this.registers.D)}${this.hex8(this.registers.E)}`,
      `HL=${this.hex8(this.registers.H)}${this.hex8(this.registers.L)}`,
      `SP=${this.hex16(this.registers.stackPointer)}`
    ].join(' ')

    const flagBits = [
      this.isFlagSet(Flag.S) ? 'S' : '.',
      this.isFlagSet(Flag.Z) ? 'Z' : '.',
      this.isFlagSet(Flag.A) ? 'A' : '.',
      this.isFlagSet(Flag.P) ? 'P' : '.',
      this.isFlagSet(Flag.C) ? 'C' : '.'
    ].join('')

    return `${addrStr}  ${bytesStr}  ${mnemStr}  ${regs} [${flagBits}] (${ticks}t)`
  }

  /**
   * Decodifica y ejecuta el opcode, devolviendo sus metadatos
   * (desensamblado y ticks). Lanza si el opcode no está implementado.
   */
  private executeOpcode(opcode: number, opcodeAddress: number) {
    const result =
      this.executeTransferInstruction(opcode) ??
      this.executeAluInstruction(opcode) ??
      this.executeControlFlowInstruction(opcode, opcodeAddress) ??
      this.executeStackInstruction(opcode) ??
      this.executeSubroutineInstruction(opcode, opcodeAddress) ??
      this.executeRotateInstruction(opcode) ??
      this.executeMemoryAndPairInstruction(opcode, opcodeAddress) ??
      this.executeMiscInstruction(opcode)

    if (!result) {
      const opcodeKey = this.formatOpcodeKey(opcode)
      throw new Error(
        `Opcode no soportado: ${opcodeKey} en 0x${this.hex16(opcodeAddress)}`
      )
    }

    if (this.debug) {
      process.stderr.write(
        this.formatTraceLine(opcodeAddress, result.Disassemble, result.Ticks) +
          '\n'
      )
    }

    return result
  }

  /**
   * Ejecuta la instrucción apuntada por PC sin construir metadatos.
   *
   * Es el camino de los bucles masivos (conformance, `executeProgram`):
   * recorrer millones de instrucciones no debe pagar la creación de
   * objetos por instrucción. Para step/trace usa `executeNextInstruction`.
   */
  public executeInstruction() {
    const opcodeAddress = this.registers.programCounter
    const opcode = this.getNextByte('opcode')
    this.executeOpcode(opcode, opcodeAddress)
  }

  /**
   * Ejecuta una instrucción y devuelve qué se ejecutó y cuántos ticks
   * habría costado. Lo usan el REPL y el debugger web.
   */
  public executeNextInstruction() {
    const opcodeAddress = this.registers.programCounter
    const opcode = this.getNextByte('opcode')
    const result = this.executeOpcode(opcode, opcodeAddress)

    return {
      LastInstructionDisassembly: result.Disassemble,
      LastInstructionTicks: result.Ticks,
      LastInstructionAddress: opcodeAddress
    }
  }
}
