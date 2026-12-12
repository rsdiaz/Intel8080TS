// CPU visual view for the Intel8080TS debugger.
//
// The emulator remains the only source of truth. This file never simulates
// an instruction: it asks POST /api/step?visual=1 for the accesses the CPU
// already performed and then replays those events in didactic phases.
// The instruction is atomic on the server, so the UI always labels the
// phase player as a replay instead of pretending the CPU is waiting.

;(() => {
  'use strict'

  const $ = (id) => document.getElementById(id)

  const hex8 = (value) =>
    (value & 0xff).toString(16).toUpperCase().padStart(2, '0')
  const hex16 = (value) =>
    (value & 0xffff).toString(16).toUpperCase().padStart(4, '0')

  const CALL_RE = /^(CALL|CNZ|CZ|CNC|CC|CPO|CPE|CP|CM)\b/
  const RET_RE = /^(RET|RNZ|RZ|RNC|RC|RPO|RPE|RP|RM)\b/
  const CONDITIONAL_JUMP_RE = /^(JNZ|JZ|JNC|JC|JPO|JPE|JP|JM)\b/
  const JUMP_RE = /^(JMP|JNZ|JZ|JNC|JC|JPO|JPE|JP|JM|PCHL)\b/
  const CONDITIONAL_CALL_RE = /^(CNZ|CZ|CNC|CC|CPO|CPE|CP|CM)\b/
  const CONDITIONAL_RET_RE = /^(RNZ|RZ|RNC|RC|RPO|RPE|RP|RM)\b/

  // Only used to print the operation with its real operands; the numeric
  // result and the flags always come from the CPU state.
  const ALU_SIGNS = {
    ADD: '+',
    ADC: '+',
    ADI: '+',
    ACI: '+',
    SUB: '−',
    SBB: '−',
    SUI: '−',
    SBI: '−',
    CMP: '−',
    CPI: '−',
    ANA: '&',
    ANI: '&',
    ORA: '|',
    ORI: '|',
    XRA: '^',
    XRI: '^',
    DAA: ''
  }

  // ─── DOM ───

  const visualView = $('visual-view')
  if (!visualView) return

  const mainEl = document.querySelector('main')
  const btnViewDebugger = $('view-debugger')
  const btnViewVisual = $('view-visual')

  const bannerEl = $('cv-banner')
  const codeEl = $('cv-code')
  const codeAddrEl = $('cv-code-addr')
  const stackEl = $('cv-stack')
  const spValueEl = $('cv-sp-value')
  const spBeforeEl = $('cv-sp-before')
  const stackNoteEl = $('cv-stack-note')
  const svgDescEl = $('cv-svg-desc')
  const romEl = $('cv-rom')
  const phaseCountEl = $('cv-phase-count')
  const ticksEl = $('cv-ticks')
  const replayEl = $('cv-replay')
  const sayTitleEl = $('cv-say-title')
  const sayTextEl = $('cv-say-text')
  const phaseIndicatorEl = $('cv-phase-indicator')
  const dotsEl = $('cv-dots')

  const lessonEl = $('cv-lesson')
  const lessonStatusEl = $('cv-lesson-status')
  const lessonTitleEl = $('cv-lesson-title')
  const lessonSelectEl = $('cv-lesson-select')
  const questionEl = $('cv-question')
  const feedbackEl = $('cv-feedback')
  const conclusionEl = $('cv-conclusion')
  const choiceButtons = Array.from(document.querySelectorAll('[data-answer]'))

  const aluCardEl = $('cv-alu-card')
  const aluIntroEl = $('cv-alu-intro')
  const aluBodyEl = $('cv-alu-body')
  const aluExprEl = $('cv-alu-expr')
  const aluOpEl = $('cv-alu-op')
  const aluEqEl = $('cv-alu-eq')
  const aluRightWrapEl = $('cv-alu-right-wrap')
  const aluLeftEl = $('cv-alu-left')
  const aluRightEl = $('cv-alu-right')
  const aluResultEl = $('cv-alu-result')
  const aluFlagsEl = $('cv-alu-flags')
  const aluNoteEl = $('cv-alu-note')

  const ioCardEl = $('cv-io-card')
  const ioIntroEl = $('cv-io-intro')
  const ioBodyEl = $('cv-io-body')
  const ioExprEl = $('cv-io-expr')
  const ioByteEl = $('cv-io-byte')
  const ioPortEl = $('cv-io-port')
  const ioCharEl = $('cv-io-char')
  const ioNoteEl = $('cv-io-note')
  const ioConclusionEl = $('cv-io-conclusion')
  const consolePanelEl = $('cv-console-panel')
  const consoleTextEl = $('cv-console-text')
  const terminalSvgEl = $('cv-terminal-svg')
  const portNumberEl = $('cv-port-number')
  const ioGateEl = $('cv-io-gate')

  const stepBtn = $('cv-step')
  const nextPhaseBtn = $('cv-next-phase')
  const playBtn = $('cv-play')
  const speedSelect = $('cv-speed')
  const loadLessonBtn = $('cv-load-lesson')
  const resetLessonBtn = $('cv-reset-lesson')

  // ─── State ───

  const SPEEDS = { 1: 1600, 2: 900, 4: 500 }

  let view = 'debugger'
  let busy = false
  let halted = false
  let error = ''
  let lastState = null
  let stateListing = []
  let stateMem = null

  let current = null
  let codeKey = ''

  let playing = false
  let playTimer = null
  let speed = 1

  const lesson = {
    kind: 'call-ret', // call-ret | alu-flags | io-out
    active: false,
    stage: 'idle', // idle | question | running | done | stale
    answered: false,
    chosen: null,
    correct: null,
    atRet: false,
    nearRet: false
  }

  // ─── Tiny helpers ───

  async function api(path, options = {}) {
    const headers = {}
    if (options.body && typeof options.body === 'string') {
      headers['Content-Type'] = 'application/json'
    }
    const response = await fetch(path, { headers, ...options })
    let data = null
    try {
      data = await response.json()
    } catch {
      throw new Error(`HTTP ${response.status}`)
    }
    if (!response.ok) {
      throw new Error(data?.error || `HTTP ${response.status}`)
    }
    return data
  }

  function setText(id, text) {
    const el = $(id)
    if (el) el.textContent = text
  }

  function setHot(id, hot, className = 'is-hot') {
    const el = $(id)
    if (!el) return
    el.classList.toggle(className, Boolean(hot))
  }

  function showBanner(message, kind = 'error') {
    bannerEl.textContent = message
    bannerEl.classList.toggle('is-info', kind === 'info')
    bannerEl.hidden = false
  }

  function hideBanner() {
    bannerEl.hidden = true
  }

  function setError(message) {
    error = message
    showBanner(message, 'error')
  }

  function clearError() {
    error = ''
    if (!halted) hideBanner()
  }

  function describeState(state) {
    if (!state) return 'sin estado'
    return `PC 0x${hex16(state.registers.programCounter)} · SP 0x${hex16(
      state.registers.stackPointer
    )}`
  }

  // ASCII printables are the only bytes a terminal can show as themselves.
  // Anything else gets a visible placeholder instead of leaking control
  // characters into the strip or pretending the device printed them.
  function printableChar(value) {
    if (value === 0x0a) return '⏎'
    if (value === 0x09) return '⇥'
    if (value >= 0x20 && value <= 0x7e) return String.fromCharCode(value)
    return '·'
  }

  function isIoLesson() {
    return lesson.active && lesson.kind === 'io-out'
  }

  // ─── API reads ───

  async function fetchState() {
    return api('/api/state')
  }

  async function fetchDisasm(addr, count = 24) {
    const data = await api(`/api/disasm?addr=${hex16(addr)}&count=${count}`)
    return Array.isArray(data.instructions) ? data.instructions : []
  }

  async function readMemory(addr, count) {
    const data = await api(`/api/memory?addr=${hex16(addr)}&count=${count}`)
    return {
      base: data.address & 0xffff,
      bytes: Array.isArray(data.bytes) ? data.bytes : []
    }
  }

  function byteFrom(snapshot, addr) {
    if (!snapshot) return null
    const offset = (addr - snapshot.base) & 0xffff
    if (offset < snapshot.bytes.length) return snapshot.bytes[offset]
    return null
  }

  // ─── Phase model ───

  // The server emits one ordered access list. The didactic model groups it
  // without changing the order: a fetch, one phase per stack access, and a
  // final control transfer when the instruction actually jumped.
  function buildPhases(step) {
    const events = Array.isArray(step.visual?.events) ? step.visual.events : []
    const phases = []

    const fetchEvents = events.filter(
      (event) => event.kind === 'opcode-read' || event.kind === 'operand-read'
    )
    if (fetchEvents.length > 0) {
      phases.push({ type: 'fetch', events: fetchEvents })
    }

    for (const event of events) {
      if (event.kind === 'stack-write' || event.kind === 'stack-read') {
        phases.push({ type: 'stack', events: [event], event })
      }
    }

    const alu = events.find((event) => event.kind === 'alu')
    if (alu) {
      phases.push({ type: 'alu', events: [alu], event: alu })
    }

    // OUT is the only I/O event in this lesson. One phase per delivery so
    // the byte can be shown arriving at the port, not as a state diff.
    for (const event of events) {
      if (event.kind === 'io-write') {
        phases.push({ type: 'io', events: [event], event })
      }
    }

    const transfer = events.find((event) => event.kind === 'control-transfer')
    if (transfer) {
      phases.push({ type: 'control', events: [transfer], event: transfer })
    }

    // A step without observable accesses still gets one honest phase; it
    // must not invent arrows, but the player needs something to show.
    if (phases.length === 0) {
      phases.push({ type: 'none', events: [] })
    }

    return phases
  }

  function instructionInfo(step, listing) {
    const entry = listing.find((item) => item.address === step.address) || null
    const mnemonic =
      String(step.disassembly || '')
        .trim()
        .split(/\s+/)[0] || ''
    const length = entry?.length || 1
    return {
      entry,
      mnemonic,
      length,
      returnAddress: (step.address + length) & 0xffff
    }
  }

  function phaseState() {
    if (!current) {
      return {
        pc: lastState?.registers.programCounter ?? 0,
        sp: lastState?.registers.stackPointer ?? 0,
        regs: lastState?.registers ?? {},
        flags: lastState?.flags ?? {},
        isLast: true,
        phase: null,
        changed: []
      }
    }

    const { before, after, phases } = current
    const phase = phases[current.index] || null
    const isLast = current.index === phases.length - 1
    const regs = isLast ? after.registers : before.registers

    let sp = isLast
      ? after.registers.stackPointer
      : before.registers.stackPointer
    if (phase?.type === 'stack') {
      sp = phase.event.stackPointer
    }
    if (phase?.type === 'control') {
      sp = after.registers.stackPointer
    }

    let pc = after.registers.programCounter
    if (!isLast && phase?.type === 'fetch') {
      pc = before.registers.programCounter
    } else if (!isLast && phase?.type === 'stack') {
      pc = current.returnAddress
    } else if (!isLast && phase?.type === 'io') {
      // The OUT has already fetched its opcode and port, so during the
      // replay of the delivery the PC is at the next instruction.
      pc = current.returnAddress
    } else if (!isLast && phase?.type === 'control') {
      pc = after.registers.programCounter
    }

    const changed = isLast
      ? ['A', 'B', 'C', 'D', 'E', 'H', 'L'].filter(
          (key) => before.registers[key] !== after.registers[key]
        )
      : []

    return {
      pc,
      sp,
      regs,
      flags: isLast ? after.flags : before.flags,
      isLast,
      phase,
      changed
    }
  }

  // ─── Rendering: code ───

  function renderCode() {
    const listing = current ? current.listing : stateListing
    const highlight = current
      ? current.executed
      : lastState?.registers.programCounter
    const key = `${listing.map((i) => i.address).join(',')}|${highlight}|${
      current ? current.phases.length : 0
    }`
    if (key === codeKey) return
    codeKey = key

    codeEl.textContent = ''
    if (!listing.length) {
      const empty = document.createElement('div')
      empty.className = 'cv-line'
      empty.textContent = 'Sin desensamblado.'
      codeEl.appendChild(empty)
      return
    }

    for (const insn of listing) {
      const isCurrent = insn.address === highlight
      const line = document.createElement('div')
      line.className = 'cv-line' + (isCurrent ? ' is-current' : '')
      line.setAttribute('role', 'listitem')
      if (isCurrent) line.setAttribute('aria-current', 'step')

      const addr = document.createElement('span')
      addr.className = 'cv-addr'
      addr.textContent = hex16(insn.address)

      const bytes = document.createElement('span')
      bytes.className = 'cv-bytes'
      bytes.textContent = insn.bytes.map((b) => hex8(b)).join(' ')

      const mnem = document.createElement('span')
      mnem.className = 'cv-mnem'
      if (isCurrent) {
        const head = document.createElement('u')
        head.textContent = String(insn.disassembly).split(/\s+/)[0]
        mnem.appendChild(head)
        mnem.appendChild(
          document.createTextNode(
            String(insn.disassembly).slice(head.textContent.length)
          )
        )
        const caret = document.createElement('span')
        caret.className = 'cv-caret'
        caret.setAttribute('aria-hidden', 'true')
        mnem.appendChild(caret)
      } else {
        mnem.textContent = insn.disassembly
      }

      line.append(addr, bytes, mnem)
      codeEl.appendChild(line)
    }

    const active = codeEl.querySelector('.is-current')
    if (active) {
      requestAnimationFrame(() => {
        // Scroll only the code panel. scrollIntoView would also move the
        // page's own scroll container and hide the header on narrow screens.
        const codeRect = codeEl.getBoundingClientRect()
        const activeRect = active.getBoundingClientRect()
        const top = activeRect.top - codeRect.top + codeEl.scrollTop
        const bottom = top + activeRect.height
        if (
          top < codeEl.scrollTop ||
          bottom > codeEl.scrollTop + codeEl.clientHeight
        ) {
          codeEl.scrollTop = Math.max(
            0,
            top - Math.floor(codeEl.clientHeight / 2)
          )
        }
      })
    }
  }

  // ─── Rendering: diagram ───

  const BOXES = [
    'cv-box-pc',
    'cv-box-sp',
    'cv-box-ctrl',
    'cv-box-bus',
    'cv-box-ram',
    'cv-box-stack',
    'cv-box-a',
    'cv-box-b',
    'cv-box-c',
    'cv-box-d',
    'cv-box-e',
    'cv-box-h',
    'cv-box-l',
    'cv-box-port',
    'cv-box-term'
  ]
  const WIRES = [
    'cv-wire-pc-ctrl',
    'cv-wire-ctrl-bus',
    'cv-wire-bus-ram',
    'cv-wire-bus-stack',
    'cv-wire-stack-bus',
    'cv-wire-ctrl-pc',
    'cv-wire-bus-port',
    'cv-wire-port-term'
  ]
  const VALUE_IDS = [
    'cv-pc-value',
    'cv-ctrl-value',
    'cv-bus-value',
    'cv-a-value',
    'cv-b-value',
    'cv-c-value',
    'cv-d-value',
    'cv-e-value',
    'cv-h-value',
    'cv-l-value',
    'cv-ram-1',
    'cv-ram-2',
    'cv-ram-3',
    'cv-ram-4',
    'cv-stack-line-1',
    'cv-stack-line-2',
    'cv-stack-line-3',
    'cv-flow-label',
    'cv-port-number',
    'cv-terminal-svg'
  ]

  function clearDiagramClasses() {
    for (const id of [...BOXES, ...WIRES, ...VALUE_IDS]) {
      const el = $(id)
      if (!el) continue
      el.classList.remove('is-hot')
    }
  }

  function stackByte(addr) {
    let value = null
    if (current?.preMem) {
      value = byteFrom(current.preMem, addr)
    } else if (stateMem) {
      value = byteFrom(stateMem, addr)
    } else if (current?.postMem) {
      value = byteFrom(current.postMem, addr)
    }

    if (current) {
      for (let i = 0; i <= current.index; i++) {
        const phase = current.phases[i]
        if (
          phase.type === 'stack' &&
          phase.event.kind === 'stack-write' &&
          phase.event.address === addr
        ) {
          value = phase.event.value
        }
      }

      // A future write of this instruction has not happened yet in the
      // replay. Hide it (even if RAM held an old value) so the phase order
      // is read from the events, not from a previous session.
      for (let i = current.index + 1; i < current.phases.length; i++) {
        const phase = current.phases[i]
        if (
          phase.type === 'stack' &&
          phase.event.kind === 'stack-write' &&
          phase.event.address === addr
        ) {
          return null
        }
      }
    }

    return value
  }

  function currentIoEvent() {
    if (!current) return null
    return current.events.find((event) => event.kind === 'io-write') || null
  }

  // The server sends consoleOutput in both snapshots. Before the OUT phase
  // the strip shows the state before the instruction; from the delivery
  // phase on it shows the state after. No character is fabricated: if the
  // snapshot does not contain it, it is not painted.
  function consoleOutputAtPhase() {
    if (!current) return lastState?.consoleOutput || ''
    const ioIndex = current.phases.findIndex((item) => item.type === 'io')
    if (ioIndex >= 0 && current.index < ioIndex) {
      return current.before.consoleOutput || ''
    }
    return current.after.consoleOutput || ''
  }

  function terminalTail(text, max = 6) {
    if (!text) return '—'
    const chars = [...text].map((char) =>
      printableChar(char.charCodeAt(0) & 0xff)
    )
    if (chars.length > max) {
      return `…${chars.slice(-max).join('')}`
    }
    return chars.join('')
  }

  function renderDiagram() {
    const ps = phaseState()
    const phase = ps.phase
    const listing = current ? current.listing : stateListing
    const mnemonic = current ? current.mnemonic : '—'

    clearDiagramClasses()

    // The port gate is part of the I/O lesson only. Hiding it (instead of
    // removing it) keeps this edit from touching the CALL and ALU layouts.
    const ioMode = isIoLesson()
    ioGateEl?.classList.toggle('is-off', !ioMode)
    if (ioMode) {
      const ioEvent = currentIoEvent()
      setText('cv-port-number', ioEvent ? hex8(ioEvent.port) : '01')
      setText('cv-terminal-svg', terminalTail(consoleOutputAtPhase()))
    } else {
      setText('cv-port-number', '—')
      setText('cv-terminal-svg', '—')
    }

    setText('cv-pc-value', hex16(ps.pc))
    setText('cv-sp-value-svg', hex16(ps.sp))
    setText('cv-ctrl-value', mnemonic || '—')

    for (const key of ['A', 'B', 'C', 'D', 'E', 'H', 'L']) {
      const value = ps.regs[key]
      const valueId = `cv-${key.toLowerCase()}-value`
      setText(valueId, value === undefined ? '--' : hex8(value))
      if (ps.changed.includes(key)) {
        setHot(valueId, true)
        setHot(`cv-box-${key.toLowerCase()}`, true)
      }
    }

    // RAM window: the next four instructions around the executed address.
    for (let i = 0; i < 4; i++) {
      const insn = listing[i]
      setText(
        `cv-ram-${i + 1}`,
        insn
          ? `${hex16(insn.address)} ${insn.bytes.map((b) => hex8(b)).join(' ')}`
          : '—'
      )
    }

    // Stack window inside RAM. When the instruction is a CALL/RET/PUSH/POP
    // the two bytes of the word are the story; otherwise show the cells
    // ending at SP. The third line always names the current SP.
    const pair = stackPair()
    const stackAddrs = pair
      ? [pair.low, pair.high]
      : [(ps.sp - 2) & 0xffff, (ps.sp - 1) & 0xffff, ps.sp]
    for (let i = 0; i < 3; i += 1) {
      const id = `cv-stack-line-${i + 1}`
      const el = $(id)
      if (el) el.classList.remove('is-hot', 'is-sp')
      const addr = stackAddrs[i]
      if (addr === undefined) {
        setText(id, `SP   ${hex16(ps.sp)}`)
        setHot(id, true, 'is-sp')
        continue
      }
      const value = stackByte(addr)
      setText(id, `${hex16(addr)}  ${value === null ? '··' : hex8(value)}`)
      const isEvent = phase?.type === 'stack' && phase.event.address === addr
      setHot(id, isEvent)
      if (addr === ps.sp) setHot(id, true, 'is-sp')
    }

    let busText = '8 bits'
    let flow = 'sin fase activa'

    if (phase?.type === 'fetch') {
      busText = 'LEE'
      flow = `lee instrucción en 0x${hex16(current.executed)}`
      for (const id of [
        'cv-box-pc',
        'cv-box-ctrl',
        'cv-box-bus',
        'cv-box-ram'
      ]) {
        setHot(id, true)
      }
      for (const id of [
        'cv-wire-pc-ctrl',
        'cv-wire-ctrl-bus',
        'cv-wire-bus-ram'
      ]) {
        setHot(id, true)
      }
      setHot('cv-pc-value', true)
    } else if (phase?.type === 'stack' && phase.event.kind === 'stack-write') {
      busText = `ESC ${hex8(phase.event.value)}`
      flow = `escribe ${hex8(phase.event.value)} → 0x${hex16(
        phase.event.address
      )}`
      setHot('cv-box-bus', true)
      setHot('cv-box-stack', true)
      setHot('cv-wire-bus-stack', true)
      setHot('cv-flow-label', true)
    } else if (phase?.type === 'stack' && phase.event.kind === 'stack-read') {
      busText = `LEE ${hex8(phase.event.value)}`
      flow = `lee ${hex8(phase.event.value)} ← 0x${hex16(phase.event.address)}`
      setHot('cv-box-bus', true)
      setHot('cv-box-stack', true)
      setHot('cv-wire-stack-bus', true)
      setHot('cv-flow-label', true)
    } else if (phase?.type === 'alu') {
      busText = 'ALU'
      flow = `${phase.event.operation} ${hex8(phase.event.left)} → ${hex8(
        phase.event.result
      )}`
      setHot('cv-box-a', true)
      setHot('cv-box-ctrl', true)
      setHot('cv-flow-label', true)
    } else if (phase?.type === 'io') {
      const event = phase.event
      busText = `SALE ${hex8(event.value)}`
      flow = `puerto ${hex8(event.port)} ← ${hex8(event.value)} «${printableChar(
        event.value
      )}»`
      for (const id of [
        'cv-box-bus',
        'cv-box-port',
        'cv-box-term',
        'cv-wire-bus-port',
        'cv-wire-port-term',
        'cv-port-number',
        'cv-terminal-svg',
        'cv-flow-label'
      ]) {
        setHot(id, true)
      }
    } else if (phase?.type === 'control') {
      busText = 'SALTA'
      flow = `salta → 0x${hex16(phase.event.to)}`
      setHot('cv-box-ctrl', true)
      setHot('cv-box-pc', true)
      setHot('cv-wire-ctrl-pc', true)
      setHot('cv-flow-label', true)
      setHot('cv-pc-value', true)
    }

    setText('cv-bus-value', busText)
    setText('cv-flow-label', flow)

    // The SP is always red; the box itself stays red regardless of phase.
    $('cv-box-sp')?.classList.add('is-sp')
    $('cv-sp-value-svg')?.classList.add('is-sp')

    const phaseLabel = phase
      ? `Fase ${current.index + 1} de ${current.phases.length}`
      : 'sin fase'
    svgDescEl.textContent = `${phaseLabel}. PC 0x${hex16(
      ps.pc
    )}, SP 0x${hex16(ps.sp)}. ${flow}.`
  }

  // ─── Rendering: stack ───

  function stackWindow() {
    if (current) {
      const before = current.before.registers.stackPointer
      const after = current.after.registers.stackPointer
      const base = (Math.min(before, after) - 4) & 0xffff
      return { base, count: 12 }
    }
    const sp = lastState?.registers.stackPointer ?? 0
    return { base: (sp - 4) & 0xffff, count: 12 }
  }

  function stackPair() {
    if (!current) return null
    const hasStackEvent = current.events.some(
      (event) => event.kind === 'stack-write' || event.kind === 'stack-read'
    )
    if (!hasStackEvent) return null

    const beforeSP = current.before.registers.stackPointer
    const dis = current.disassembly
    const isCall = CALL_RE.test(dis)
    const isRet = RET_RE.test(dis)
    const isPush = /^PUSH\b/.test(dis)
    const isPop = /^POP\b/.test(dis)

    if (isCall || isPush) {
      return {
        high: (beforeSP - 1) & 0xffff,
        low: (beforeSP - 2) & 0xffff,
        highLabel: isCall ? 'PCH' : 'alto',
        lowLabel: isCall ? 'PCL' : 'bajo'
      }
    }
    if (isRet || isPop) {
      return {
        low: beforeSP,
        high: (beforeSP + 1) & 0xffff,
        highLabel: isRet ? 'PCH' : 'alto',
        lowLabel: isRet ? 'PCL' : 'bajo'
      }
    }
    return null
  }

  function renderStack() {
    const ps = phaseState()
    const phase = ps.phase
    const { base, count } = stackWindow()
    const pair = stackPair()

    stackEl.textContent = ''
    for (let i = 0; i < count; i++) {
      const addr = (base + i) & 0xffff
      const value = stackByte(addr)
      const isSP = addr === ps.sp
      const isFresh = phase?.type === 'stack' && phase.event.address === addr

      const cell = document.createElement('div')
      cell.className =
        'cv-cell' + (isSP ? ' is-sp' : '') + (isFresh ? ' is-fresh' : '')

      const addrEl = document.createElement('span')
      addrEl.className = 'cv-cell-addr'
      addrEl.textContent = hex16(addr)

      const byteEl = document.createElement('span')
      byteEl.className = 'cv-cell-byte'
      byteEl.textContent = value === null ? '··' : hex8(value)

      const tags = []
      if (isFresh && phase) {
        tags.push(phase.event.kind === 'stack-write' ? 'escritura' : 'lectura')
      }
      if (pair && addr === pair.high) tags.push(pair.highLabel)
      if (pair && addr === pair.low) tags.push(pair.lowLabel)
      if (isSP) tags.push('SP')

      const tagEl = document.createElement('span')
      tagEl.className = 'cv-cell-tag'
      tagEl.textContent = tags.length ? tags.join(' · ') : '—'

      cell.setAttribute(
        'aria-label',
        `Dirección ${hex16(addr)}, ${
          value === null ? 'vacío' : `byte ${hex8(value)}`
        }${tags.length ? `, ${tags.join(', ')}` : ''}`
      )

      cell.append(addrEl, byteEl, tagEl)
      stackEl.appendChild(cell)
    }

    spValueEl.textContent = `0x${hex16(ps.sp)}`
    if (current && current.before.registers.stackPointer !== ps.sp) {
      spBeforeEl.textContent = `antes 0x${hex16(
        current.before.registers.stackPointer
      )}`
    } else {
      spBeforeEl.textContent = ''
    }

    if (current) {
      const dis = current.disassembly
      if (CALL_RE.test(dis)) {
        stackNoteEl.innerHTML =
          'En un <b>CALL</b> el byte alto va primero: se escribe <b>0xEFFF</b> y después <b>0xEFFE</b>. El par <b>0A 01</b> es <b>0x010A</b> en little-endian.'
      } else if (RET_RE.test(dis)) {
        stackNoteEl.innerHTML =
          'En un <b>RET</b> se lee primero el byte bajo (<b>0xEFFE</b>) y luego el alto (<b>0xEFFF</b>). Los bytes no se borran: solo cambia <b>SP</b>.'
      } else if (/^PUSH\b/.test(dis)) {
        stackNoteEl.innerHTML =
          'Un <b>PUSH</b> guarda un par de 16 bits; primero el byte alto. La pila crece hacia abajo.'
      } else if (/^POP\b/.test(dis)) {
        stackNoteEl.innerHTML =
          'Un <b>POP</b> lee el par desde la pila; primero el byte bajo. <b>SP</b> sube.'
      } else {
        stackNoteEl.innerHTML =
          'La pila es una ventana sobre la misma RAM, no otra memoria. <b>SP</b> marca la última posición escrita.'
      }
    } else {
      stackNoteEl.innerHTML =
        'La pila es una ventana sobre la misma RAM, no otra memoria. <b>SP</b> marca la última posición escrita.'
    }
  }

  // ─── Rendering: narration ───

  function fetchBytes() {
    const phase = current.phases.find((p) => p.type === 'fetch')
    if (!phase) return []
    return phase.events.map((event) => event.value)
  }

  function changedRegisterText(ps) {
    if (!ps.changed.length) return ''
    const parts = ps.changed.map((key) => {
      const before = current.before.registers[key]
      const after = current.after.registers[key]
      return `${key} pasa de ${hex8(before)} a ${hex8(after)}`
    })
    return ` Al terminar, ${parts.join('; ')}.`
  }

  function phaseTitle() {
    const phase = current.phases[current.index]
    const dis = current.disassembly
    if (phase.type === 'fetch') {
      return `Búsqueda · leer la instrucción`
    }
    if (phase.type === 'stack') {
      const isWrite = phase.event.kind === 'stack-write'
      if (CALL_RE.test(dis) || /^PUSH\b/.test(dis)) {
        const writesSoFar = current.phases
          .slice(0, current.index + 1)
          .filter(
            (p) => p.type === 'stack' && p.event.kind === 'stack-write'
          ).length
        return isWrite
          ? `Pila · escribir el byte ${writesSoFar === 1 ? 'alto' : 'bajo'}`
          : 'Pila · leer'
      }
      if (RET_RE.test(dis) || /^POP\b/.test(dis)) {
        const readsSoFar = current.phases
          .slice(0, current.index + 1)
          .filter(
            (p) => p.type === 'stack' && p.event.kind === 'stack-read'
          ).length
        return isWrite
          ? 'Pila · escribir'
          : `Pila · leer el byte ${readsSoFar === 1 ? 'bajo' : 'alto'}`
      }
      return isWrite ? 'Pila · escribir' : 'Pila · leer'
    }
    if (phase.type === 'control') {
      return `Salto · ${current.mnemonic} a 0x${hex16(phase.event.to)}`
    }
    if (phase.type === 'alu') {
      return `ALU · ${phase.event.operation}`
    }
    if (phase.type === 'io') {
      return `E/S · OUT al puerto 0x${hex8(phase.event.port)}`
    }
    return 'Sin accesos observables'
  }

  function phaseText(ps) {
    const phase = current.phases[current.index]
    const dis = current.disassembly
    const bytes = fetchBytes()
    const byteText = bytes.map((b) => hex8(b)).join(' ')
    const destMatch = String(dis).match(/0x([0-9A-Fa-f]{4})/)
    const dest = destMatch ? `0x${destMatch[1].toUpperCase()}` : ''

    if (phase.type === 'fetch') {
      let text = `El PC apunta a 0x${hex16(
        current.executed
      )} y la CPU lee ${bytes.length} byte${
        bytes.length === 1 ? '' : 's'
      }: ${byteText}.`

      if (CALL_RE.test(dis)) {
        text += ` El primero identifica un CALL; los dos siguientes forman el destino ${dest} en little-endian. Ese destino no es la dirección de vuelta.`
      } else if (RET_RE.test(dis)) {
        text += ` El opcode dice RET. La dirección de vuelta no está en el código: está en la pila.`
      } else if (JUMP_RE.test(dis)) {
        text += ` La instrucción es ${dis}. El destino ${dest} solo se usa si la condición se cumple.`
      } else if (/^PUSH\b/.test(dis) || /^POP\b/.test(dis)) {
        text += ` La instrucción es ${dis}; el valor viaja entre un registro y la pila.`
      } else if (/^OUT\b/.test(dis)) {
        text += ` La instrucción es OUT. El segundo byte es el número de puerto, no una dirección: la CPU lo entrega tal cual al dispositivo de ese puerto.`
      } else if (
        /^HLT\b/.test(dis) &&
        lesson.active &&
        lesson.kind === 'io-out'
      ) {
        text = `HLT detiene la CPU. No hay ninguna instrucción que imprima: los dos caracteres de la terminal salieron de dos OUT al puerto 01. La CPU nunca imprimió nada; solo escribió dos bytes.`
      } else {
        text += ` La instrucción es ${dis}.`
      }

      if (ps.isLast) {
        text += changedRegisterText(ps)
        const noTransfer = !current.events.some(
          (event) => event.kind === 'control-transfer'
        )
        if (CONDITIONAL_CALL_RE.test(dis) && noTransfer) {
          text += ` La condición no se cumple: no se llama a ${
            dest || 'la subrutina'
          }; el PC sigue en 0x${hex16(ps.pc)}.`
        } else if (CONDITIONAL_RET_RE.test(dis) && noTransfer) {
          text += ` La condición no se cumple: no se retorna; el PC sigue en 0x${hex16(
            ps.pc
          )}.`
        } else if (CONDITIONAL_JUMP_RE.test(dis) && noTransfer) {
          if (current.mnemonic === 'JNZ') {
            text += ` Z=1, así que no salta: el PC sigue en 0x${hex16(ps.pc)}.`
          } else if (current.mnemonic === 'JZ') {
            text += ` Z=0, así que no salta: el PC sigue en 0x${hex16(ps.pc)}.`
          } else {
            text += ` La condición no se cumple: el PC sigue en 0x${hex16(
              ps.pc
            )}, no salta.`
          }
        }
      }
      return text
    }

    if (phase.type === 'stack' && phase.event.kind === 'stack-write') {
      const event = phase.event
      if (CALL_RE.test(dis)) {
        const writesSoFar = current.phases
          .slice(0, current.index + 1)
          .filter(
            (p) => p.type === 'stack' && p.event.kind === 'stack-write'
          ).length
        if (writesSoFar === 1) {
          return `El PC ya apunta a 0x${hex16(
            current.returnAddress
          )}, la instrucción siguiente al CALL. Para poder volver allí, la CPU escribe primero el byte alto de 0x${hex16(
            current.returnAddress
          )} (${hex8(event.value)}) en 0x${hex16(
            event.address
          )}. La pila crece hacia abajo: SP=0x${hex16(
            event.stackPointer
          )}. El 8080 empuja el byte alto primero; el bajo queda en la dirección más baja, que es la que RET leerá primero.`
        }
        const retLow = current.returnAddress & 0xff
        const retHigh = (current.returnAddress >> 8) & 0xff
        return `Ahora escribe el byte bajo (${hex8(event.value)}) en 0x${hex16(
          event.address
        )}. El par ${hex8(retLow)} ${hex8(retHigh)} es 0x${hex16(
          current.returnAddress
        )} en little-endian. SP queda en 0x${hex16(
          event.stackPointer
        )}. No se guarda ${dest || 'el destino'}: eso es el destino, no la vuelta.`
      }
      return `La CPU escribe ${hex8(event.value)} en 0x${hex16(
        event.address
      )}. La pila crece hacia abajo: SP pasa a 0x${hex16(event.stackPointer)}.`
    }

    if (phase.type === 'stack' && phase.event.kind === 'stack-read') {
      const event = phase.event
      if (RET_RE.test(dis)) {
        const readsSoFar = current.phases
          .slice(0, current.index + 1)
          .filter(
            (p) => p.type === 'stack' && p.event.kind === 'stack-read'
          ).length
        if (readsSoFar === 1) {
          return `RET lee primero el byte bajo en 0x${hex16(
            event.address
          )}: ${hex8(
            event.value
          )}. La pila se lee al revés de como se escribió: el bajo está en la dirección más baja. SP sube a 0x${hex16(
            event.stackPointer
          )}.`
        }
        const reads = current.phases
          .filter((p) => p.type === 'stack' && p.event.kind === 'stack-read')
          .map((p) => p.event)
        const low = reads[0]?.value ?? 0
        const high = reads[1]?.value ?? 0
        const ret = (low | (high << 8)) & 0xffff
        return `Ahora lee el byte alto en 0x${hex16(event.address)}: ${hex8(
          event.value
        )}. Juntos forman 0x${hex16(
          ret
        )}, la dirección de vuelta. SP vuelve a 0x${hex16(event.stackPointer)}.`
      }
      return `La CPU lee ${hex8(event.value)} de 0x${hex16(
        event.address
      )}; SP sube a 0x${hex16(event.stackPointer)}.`
    }

    if (phase.type === 'control') {
      const event = phase.event
      if (RET_RE.test(dis)) {
        const reads = current.phases
          .filter((p) => p.type === 'stack' && p.event.kind === 'stack-read')
          .map((p) => p.event)
        const low = reads[0]?.value ?? 0
        const high = reads[1]?.value ?? 0
        const ret = (low | (high << 8)) & 0xffff
        const retText =
          ret === 0x010a
            ? ' y vuelve a DCR B, la instrucción siguiente al CALL'
            : ''
        const bytesText =
          reads.length >= 2
            ? `Los bytes ${hex8(low)} ${hex8(
                high
              )} siguen en 0x${hex16(reads[0].address)}/0x${hex16(
                reads[1].address
              )}: `
            : ''
        return `El PC carga 0x${hex16(
          ret
        )} desde la pila${retText}. ${bytesText}RET no borra la pila, solo mueve SP a 0x${hex16(
          ps.sp
        )}.`
      }
      if (CALL_RE.test(dis)) {
        return `Con la dirección de vuelta a salvo, el PC salta a 0x${hex16(
          event.to
        )}. La CPU no recuerda el CALL: lo que la trae de vuelta es la pila.`
      }
      return `El PC salta de 0x${hex16(event.from)} a 0x${hex16(event.to)}.`
    }

    if (phase.type === 'io') {
      const event = phase.event
      const char = printableChar(event.value)
      return `El byte 0x${hex8(event.value)} viaja de A al puerto 0x${hex8(
        event.port
      )}. El 8080 no sabe que 0x${hex8(
        event.value
      )} sea una letra: para la CPU es un número de 8 bits. El dispositivo del puerto 0x${hex8(
        event.port
      )} decide qué significa, y este lo convierte en el carácter «${char}».`
    }

    if (phase.type === 'alu') {
      const event = phase.event
      if (event.operation === 'DAA') {
        return `DAA no suma un operando: corrige 0x${hex8(
          event.left
        )} a 0x${hex8(event.result)} usando AC y CY. AC venía a ${
          current.before.flags.A ? '1' : '0'
        } y CY a ${
          current.before.flags.C ? '1' : '0'
        }. Sin AC la corrección decimal sería otra.`
      }
      const sign = ALU_SIGNS[event.operation] || '+'
      return `La ALU opera 0x${hex8(event.left)} ${sign} 0x${hex8(
        event.right
      )}${event.carryIn ? ' + 1 (CY)' : ''} y deja 0x${hex8(
        event.result
      )} en A. AC marca el acarreo del nibble bajo (bit 3) y CY el del byte (bit 7); aquí AC=${
        current.after.flags.A ? 1 : 0
      } y CY=${current.after.flags.C ? 1 : 0}.`
    }

    return 'Esta instrucción no produjo accesos de memoria observables; el estado final está en el diagrama.'
  }

  function renderNarration() {
    if (current) {
      const ps = phaseState()
      sayTitleEl.textContent = phaseTitle()
      sayTextEl.textContent = phaseText(ps)
      phaseIndicatorEl.textContent = `Fase ${current.index + 1} de ${
        current.phases.length
      }`
      phaseCountEl.textContent = `${current.index + 1} / ${
        current.phases.length
      }`
      ticksEl.textContent = String(current.ticks)
      replayEl.hidden = false

      dotsEl.textContent = ''
      for (let i = 0; i < current.phases.length; i++) {
        const dot = document.createElement('i')
        dot.className = 'cv-dot' + (i <= current.index ? ' is-on' : '')
        dotsEl.appendChild(dot)
      }
    } else {
      sayTitleEl.textContent = lastState?.halted
        ? 'CPU detenida'
        : 'Estado actual'
      let text = `${describeState(
        lastState
      )}. Pulsa Siguiente instrucción para ejecutar y explicar el paso.`
      if (lastState?.halted) {
        text =
          lesson.active && lesson.kind === 'io-out'
            ? 'La CPU está detenida (HLT). La lección terminó: nunca imprimió nada; escribió 0x41 y 0x42 en el puerto 1 y la terminal los convirtió en AB.'
            : 'La CPU está detenida (HALT). Reinicia la lección o vuelve al debugger para cargar otra ROM.'
      } else if (lesson.active && lesson.stage === 'loading') {
        text =
          lesson.kind === 'alu-flags'
            ? 'Cargando alu-flags.com en 0x0100…'
            : lesson.kind === 'io-out'
              ? 'Cargando hello.com en 0x0100…'
              : 'Cargando la lección y buscando el CALL en 0x0107…'
      } else if (
        lesson.active &&
        lesson.kind === 'call-ret' &&
        lesson.stage === 'question'
      ) {
        text =
          'Detente antes de ejecutar. Predice qué dirección guardará el CALL en la pila; después verás las fases reales.'
      } else if (lesson.active && lesson.kind === 'alu-flags') {
        text =
          lesson.stage === 'running'
            ? 'Lección cargada en 0x0100. Avanza instrucción a instrucción: en ADD, ADI y DAA aparecerá la tarjeta de la ALU.'
            : 'Elige una lección y pulsa Cargar lección.'
      } else if (lesson.active && lesson.kind === 'io-out') {
        text =
          lesson.stage === 'running'
            ? 'hello.com cargado en 0x0100. Avanza: MVI carga la A, OUT la entrega al puerto 1 y HLT cierra el programa.'
            : 'Elige una lección y pulsa Cargar lección.'
      } else if (lesson.active && lesson.stage === 'stale') {
        text =
          'El estado del CPU cambió mientras estabas fuera. Reinicia la lección para volver a un punto conocido.'
      }
      sayTextEl.textContent = text
      phaseIndicatorEl.textContent = 'Fase — de —'
      phaseCountEl.textContent = '—'
      ticksEl.textContent = '—'
      replayEl.hidden = true
      dotsEl.textContent = ''
    }
    codeAddrEl.textContent = current
      ? `· 0x${hex16(current.executed)}`
      : `· PC 0x${hex16(lastState?.registers.programCounter ?? 0)}`
    romEl.textContent = lesson.active
      ? lesson.kind === 'alu-flags'
        ? 'alu-flags.com'
        : lesson.kind === 'io-out'
          ? 'hello.com'
          : 'factorial.com'
      : 'sesión actual'
  }

  // ─── Rendering: lesson ───

  function renderLesson() {
    lessonEl.hidden = !lesson.active
    lessonTitleEl.textContent =
      lesson.kind === 'alu-flags'
        ? 'ALU y flags: dos acarreos'
        : lesson.kind === 'io-out'
          ? 'De dónde sale la A'
          : '¿Adónde vuelve RET?'
    if (lessonSelectEl.value !== lesson.kind) {
      lessonSelectEl.value = lesson.kind
    }
    if (!lesson.active) return

    const stageText = {
      loading: 'Cargando…',
      question: 'Predicción',
      running: 'Reproducción',
      done: 'Completada',
      stale: 'Estado cambiado',
      idle: 'Sin cargar'
    }
    lessonStatusEl.textContent = lesson.nearRet
      ? 'Última parada'
      : stageText[lesson.stage] || ''

    const showQuestion =
      lesson.kind === 'call-ret' &&
      (lesson.stage === 'question' ||
        lesson.stage === 'running' ||
        lesson.stage === 'stale')
    questionEl.hidden = !showQuestion
    conclusionEl.hidden = !(
      lesson.kind === 'call-ret' && lesson.stage === 'done'
    )
    ioConclusionEl.hidden = !(
      lesson.kind === 'io-out' && lesson.stage === 'done'
    )

    if (lesson.kind === 'call-ret' && lesson.answered) {
      feedbackEl.hidden = false
      feedbackEl.classList.toggle('is-wrong', !lesson.correct)
      if (lesson.stage === 'stale') {
        feedbackEl.textContent =
          'El estado del CPU cambió mientras estabas fuera. Reinicia la lección para volver a 0x0107 y repetir la predicción.'
      } else if (lesson.correct) {
        feedbackEl.textContent =
          'Correcto: 0x010A. Es la instrucción siguiente al CALL, donde está DCR B. 0x0111 es el destino y 0x0107 es la dirección del propio CALL.'
      } else {
        feedbackEl.textContent =
          'No exactamente. La CPU guarda 0x010A, la instrucción siguiente al CALL. El destino 0x0111 no se guarda; la dirección del CALL 0x0107 tampoco.'
      }
    } else {
      feedbackEl.hidden = true
    }

    for (const button of choiceButtons) {
      const answer = button.dataset.answer
      button.disabled =
        busy || lesson.stage !== 'question' || lesson.answered || Boolean(error)
      button.classList.toggle('is-chosen', lesson.chosen === answer)
      button.classList.toggle(
        'is-correct',
        lesson.answered && lesson.correct && lesson.chosen === answer
      )
      button.classList.toggle(
        'is-wrong',
        lesson.answered && !lesson.correct && lesson.chosen === answer
      )
    }
  }

  function currentAluEvent() {
    if (!current) return null
    return current.events.find((event) => event.kind === 'alu') || null
  }

  function renderNibbles(container, value, carryLow, carryHigh) {
    container.textContent = ''
    const digits = hex8(value)
    const high = document.createElement('span')
    high.className = 'cv-nibble cv-nibble-high'
    high.textContent = digits[0]
    high.setAttribute('aria-label', `nibble alto ${digits[0]}`)
    if (carryHigh) high.classList.add('is-carry')
    const low = document.createElement('span')
    low.className = 'cv-nibble cv-nibble-low'
    low.textContent = digits[1]
    low.setAttribute('aria-label', `nibble bajo ${digits[1]}`)
    if (carryLow) low.classList.add('is-carry')
    container.append(high, low)
  }

  function flagChip(label, hint, before, after) {
    const chip = document.createElement('span')
    chip.className = 'cv-flag-chip' + (after ? ' is-on' : '')
    if (before !== after) chip.classList.add('is-changed')
    chip.textContent = `${label} · ${hint}: ${before ? 1 : 0}${
      before !== after ? ` → ${after ? 1 : 0}` : ''
    }`
    return chip
  }

  const bcdValue = (value) => ((value >> 4) & 0x0f) * 10 + (value & 0x0f)

  function renderAluCard() {
    const isAluLesson = lesson.active && lesson.kind === 'alu-flags'
    aluCardEl.hidden = !isAluLesson
    if (!isAluLesson) return

    const event = currentAluEvent()
    aluBodyEl.hidden = !event
    aluIntroEl.hidden = Boolean(event)
    if (!event) return

    // Flags always come from the server snapshots: `before` is
    // visual.before.flags and `after` is state.flags. Nothing is
    // recalculated in the browser.
    const before = current.before.flags
    const after = current.after.flags
    const acChanged = before.A !== after.A
    const cyChanged = before.C !== after.C
    const isDaa = event.operation === 'DAA'
    const isCompare = event.operation === 'CMP' || event.operation === 'CPI'
    const sign = ALU_SIGNS[event.operation] || '+'
    const carryText = event.carryIn ? ' + 1 (CY)' : ''
    const flagBit = (value) => (value ? 1 : 0)
    // The note only says what the snapshots say: "sigue a X" when the flag
    // kept its value, "pasa de X a Y" when it moved. Causal explanations
    // are reserved for the add-like ops, where the post-op AC/CY are
    // literally the carry out of bit 3 and bit 8.
    const acText = acChanged
      ? `AC pasa de ${flagBit(before.A)} a ${flagBit(after.A)}`
      : `AC sigue a ${flagBit(after.A)}`
    const cyText = cyChanged
      ? `CY pasa de ${flagBit(before.C)} a ${flagBit(after.C)}`
      : `CY sigue a ${flagBit(after.C)}`
    const isAdd = ['ADD', 'ADC', 'ADI', 'ACI'].includes(event.operation)
    const isSub = ['SUB', 'SBB', 'SUI', 'SBI', 'CMP', 'CPI'].includes(
      event.operation
    )

    if (isDaa) {
      const correction = (event.result - event.left) & 0xff
      aluExprEl.textContent = `DAA  0x${hex8(event.left)} → 0x${hex8(
        event.result
      )}${correction ? ` (+0x${hex8(correction)})` : ''}`
    } else if (isCompare) {
      aluExprEl.textContent = `${event.operation}  0x${hex8(
        event.left
      )} ${sign} 0x${hex8(event.right)} (solo flags)`
    } else {
      aluExprEl.textContent = `${event.operation}  0x${hex8(
        event.left
      )} ${sign} 0x${hex8(event.right)}${carryText} = 0x${hex8(event.result)}`
    }

    aluOpEl.textContent = sign
    aluOpEl.hidden = isDaa
    aluRightWrapEl.hidden = isDaa
    aluEqEl.hidden = isCompare

    // AC is the carry out of bit 3 (low nibble); CY is the carry out of
    // bit 7 (the whole byte). DAA reads the incoming AC, so it highlights
    // the low nibble even though the post-DAA AC may already be 0.
    const lowCarry = (acChanged && after.A) || (isDaa && before.A)
    const highCarry = cyChanged && after.C
    renderNibbles(aluLeftEl, event.left, lowCarry, highCarry)
    renderNibbles(aluRightEl, event.right, lowCarry, highCarry)
    renderNibbles(aluResultEl, event.result, false, highCarry)

    aluFlagsEl.textContent = ''
    aluFlagsEl.append(
      flagChip('AC', 'nibble bajo (bit 3)', before.A, after.A),
      flagChip('CY', 'byte (bit 7)', before.C, after.C)
    )

    if (isDaa) {
      aluNoteEl.textContent = before.A
        ? `DAA usa AC: venía a 1, así que suma 0x06 y 0x${hex8(
            event.left
          )} pasa a 0x${hex8(
            event.result
          )}. Sin AC no habría corrección: 0x${hex8(
            event.left
          )} se quedaría igual y leeríamos ${bcdValue(
            event.left
          )} decimal en vez de ${bcdValue(event.result)}.`
        : `DAA usa AC: venía a 0, así que no suma 0x06 por el nibble bajo; la corrección, si toca, es la del nibble alto.`
    } else if (isAdd) {
      const sum = event.left + event.right + event.carryIn
      const sumText = `0x${hex8(event.left)} + 0x${hex8(event.right)}${
        event.carryIn ? ' + 1 (CY)' : ''
      } = 0x${sum.toString(16).toUpperCase()}`
      const lowNibble = `${event.left & 0x0f} + ${event.right & 0x0f}${
        event.carryIn ? ' + 1' : ''
      } = ${(event.left & 0x0f) + (event.right & 0x0f) + event.carryIn}`
      if (cyChanged && after.C) {
        aluNoteEl.textContent = `El byte entero desbordó: ${sumText}. CY se activa y A solo conserva los 8 bits (0x${hex8(
          event.result
        )}). ${acText}: el nibble bajo ${
          after.A ? 'también desbordó' : 'no desbordó'
        }.`
      } else if (acChanged && after.A) {
        aluNoteEl.textContent = `El nibble bajo desbordó: ${lowNibble}. AC se activa; ${cyText}${
          after.C
            ? ': el byte entero también desbordó'
            : cyChanged
              ? ': el byte entero no desbordó, así que el acarreo anterior no se conserva'
              : ' porque el byte entero no desbordó'
        }.`
      } else if (!after.A && !after.C) {
        aluNoteEl.textContent = `Ni el nibble bajo ni el byte desbordaron (${sumText}); ${acText} y ${cyText}.`
      } else {
        aluNoteEl.textContent = `${sumText}. ${acText} y ${cyText}.`
      }
    } else if (isSub) {
      // In SUB/CMP AC is the carry out of bit 3 of A + ~B + 1, which is
      // the opposite of the low-nibble borrow, so no overflow story here.
      aluNoteEl.textContent = `La resta 0x${hex8(event.left)} − 0x${hex8(
        event.right
      )}${
        event.carryIn ? ' − 1 (CY)' : ''
      } da 0x${hex8(event.result)}. ${cyText}: ${
        after.C
          ? 'el minuendo es menor que el sustraendo'
          : 'el minuendo no es menor que el sustraendo'
      }. ${acText} (AC es el acarreo del bit 3, no el préstamo del nibble).`
    } else {
      aluNoteEl.textContent = `${acText} y ${cyText}.`
    }
  }

  // ─── Rendering: controls ───

  function renderIoCard() {
    const active = isIoLesson()
    ioCardEl.hidden = !active
    if (!active) return

    const event = currentIoEvent()
    ioBodyEl.hidden = !event
    ioIntroEl.hidden = Boolean(event)
    if (!event) return

    const byte = hex8(event.value)
    const port = hex8(event.port)
    const char = printableChar(event.value)
    ioExprEl.textContent = `OUT ${port}  ·  A = 0x${byte}`
    ioByteEl.textContent = `0x${byte}`
    ioPortEl.textContent = `0x${port}`
    ioCharEl.textContent = char
    ioNoteEl.textContent = `A ya llevaba 0x${byte}. OUT no calcula nada: entrega ese byte al puerto ${port}. El 8080 no sabe que 0x${byte} sea una letra; el dispositivo conectado al puerto decide que signifique «${char}».`
  }

  function renderConsole() {
    const active = isIoLesson()
    consolePanelEl.hidden = !active
    if (!active) return
    const text = consoleOutputAtPhase()
    // Every render calls this; only touch the live region when the real
    // output changed, or a screen reader would repeat the same strip on
    // every phase.
    if (consoleTextEl.textContent !== text) consoleTextEl.textContent = text
  }

  function pausePlayback(render = true) {
    playing = false
    if (playTimer !== null) {
      clearTimeout(playTimer)
      playTimer = null
    }
    if (render) renderControls()
  }

  function renderControls() {
    const atEnd = current && current.index >= current.phases.length - 1
    const lessonQuestion =
      lesson.active && lesson.stage === 'question' && !lesson.answered
    const lessonStale = lesson.active && lesson.stage === 'stale'
    const blocked = busy || halted || Boolean(error)

    stepBtn.disabled = blocked || playing || lessonQuestion || lessonStale
    nextPhaseBtn.disabled = blocked || !current || (atEnd && !playing)
    playBtn.disabled = blocked || !current
    playBtn.textContent = playing ? '⏸ Pausar' : '▷ Reproducir'
    playBtn.setAttribute('aria-pressed', String(playing))
    loadLessonBtn.disabled = busy || playing
    resetLessonBtn.disabled = busy || playing || !lesson.active
    speedSelect.disabled = busy

    for (const button of choiceButtons) {
      button.disabled =
        busy || lesson.stage !== 'question' || lesson.answered || Boolean(error)
    }
  }

  function renderAll() {
    maybeCompleteLesson()
    renderCode()
    renderDiagram()
    renderStack()
    renderNarration()
    renderLesson()
    renderAluCard()
    renderIoCard()
    renderConsole()
    renderControls()
  }

  function setBusy(value) {
    busy = value
    renderControls()
  }

  // ─── Playback ───

  function schedulePlay() {
    if (!playing) return
    if (playTimer !== null) clearTimeout(playTimer)
    const delay = SPEEDS[speed] || SPEEDS[1]
    playTimer = setTimeout(() => {
      if (!playing || !current) return
      if (current.index >= current.phases.length - 1) {
        pausePlayback()
        return
      }
      current.index += 1
      renderAll()
      if (current.index >= current.phases.length - 1) {
        pausePlayback()
      } else {
        schedulePlay()
      }
    }, delay)
  }

  function togglePlay() {
    if (busy || !current || halted || error) return
    if (playing) {
      pausePlayback()
      return
    }
    if (current.index >= current.phases.length - 1) {
      current.index = 0
      renderAll()
    }
    playing = true
    renderControls()
    schedulePlay()
  }

  function nextPhase(fromPlay = false) {
    if (busy || !current || halted || error) return
    if (playing && !fromPlay) pausePlayback()
    if (current.index < current.phases.length - 1) {
      current.index += 1
      renderAll()
    }
  }

  // ─── Lesson finalization ───

  function maybeCompleteLesson() {
    if (
      lesson.active &&
      lesson.kind === 'call-ret' &&
      lesson.atRet &&
      lesson.stage !== 'done' &&
      current &&
      current.index === current.phases.length - 1 &&
      current.phases[current.index]?.type === 'control'
    ) {
      lesson.stage = 'done'
      lesson.nearRet = false
    }

    // The I/O lesson ends where the program ends: HLT. The conclusion is
    // not triggered by the number of steps, so a stale or shortened ROM
    // cannot fake the ending.
    if (
      lesson.active &&
      lesson.kind === 'io-out' &&
      lesson.stage !== 'done' &&
      current &&
      /^HLT\b/.test(current.disassembly) &&
      current.index === current.phases.length - 1
    ) {
      lesson.stage = 'done'
    }
  }

  // ─── Actions ───

  async function executeVisualStep() {
    if (busy) return null
    setBusy(true)
    pausePlayback(false)
    clearError()

    try {
      // Capture memory before the step so the stack phases can reveal each
      // write in order instead of spoiling it with post-step memory.
      const pre = await fetchState()
      if (pre.halted) {
        halted = true
        lastState = pre
        current = null
        codeKey = ''
        showBanner(
          'La CPU está detenida (HALT). Reinicia la lección o vuelve al debugger para cargar otra ROM.',
          'info'
        )
        return null
      }

      let preMem = null
      try {
        preMem = await readMemory((pre.registers.stackPointer - 8) & 0xffff, 24)
      } catch {
        preMem = null
      }

      const data = await api('/api/step?visual=1', { method: 'POST' })
      if (!data.error) {
        // Record the server state immediately. If a later disassembly read
        // fails, the static view still reflects the instruction that ran.
        lastState = data.state
        halted = Boolean(data.state.halted)
      }
      if (data.error) {
        if (/halted/i.test(data.error)) {
          halted = true
          showBanner(
            'La CPU está detenida (HALT). Reinicia la lección o vuelve al debugger.',
            'info'
          )
        }
        throw new Error(data.error)
      }

      const before = data.visual?.before || pre
      const after = data.state
      // The lesson wants the whole factorial listing, including the lines
      // before the current CALL. Outside it, always ask for a fresh window
      // so self-modifying code is not shown from a stale cache.
      let listing = stateListing
      if (
        !lesson.active ||
        !listing.some((item) => item.address === data.address)
      ) {
        listing = await fetchDisasm(data.address)
        stateListing = listing
      }
      const info = instructionInfo(data, listing)
      const phases = buildPhases(data)

      const winBase =
        (Math.min(before.registers.stackPointer, after.registers.stackPointer) -
          8) &
        0xffff
      let postMem = null
      if (!preMem) {
        try {
          postMem = await readMemory(winBase, 24)
        } catch {
          postMem = null
        }
      }

      current = {
        step: data,
        disassembly: data.disassembly,
        executed: data.address,
        ticks: data.ticks,
        before,
        after,
        events: data.visual?.events || [],
        phases,
        index: 0,
        listing,
        entry: info.entry,
        mnemonic: info.mnemonic,
        length: info.length,
        returnAddress: info.returnAddress,
        preMem,
        postMem
      }

      if (halted) {
        showBanner(
          'La instrucción dejó la CPU detenida (HALT). El paso se muestra como reproducción del último paso.',
          'info'
        )
      }

      if (lesson.active && lesson.kind === 'call-ret') {
        if (CALL_RE.test(current.disassembly) && current.executed === 0x0107) {
          lesson.stage = 'running'
          lesson.nearRet = false
        }
        if (RET_RE.test(current.disassembly) && current.executed === 0x011a) {
          lesson.atRet = true
          lesson.nearRet = false
          lesson.stage = 'running'
        } else if (after.registers.programCounter === 0x011a) {
          lesson.nearRet = true
        } else {
          lesson.nearRet = false
        }
      }

      return current
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      current = null
      codeKey = ''
      setError(`No se pudo ejecutar el paso: ${message}`)
      return null
    } finally {
      setBusy(false)
      renderAll()
    }
  }

  async function stepNext() {
    if (
      busy ||
      playing ||
      halted ||
      error ||
      (lesson.active && lesson.stage === 'question' && !lesson.answered)
    ) {
      return
    }
    await executeVisualStep()
  }

  async function loadLesson() {
    if (busy) return
    setBusy(true)
    pausePlayback(false)
    clearError()
    hideBanner()
    halted = false
    current = null
    codeKey = ''
    lastState = null
    stateListing = []
    stateMem = null
    lesson.active = true
    lesson.stage = 'loading'
    lesson.answered = false
    lesson.chosen = null
    lesson.correct = null
    lesson.atRet = false
    lesson.nearRet = false
    renderAll()

    try {
      const romPath =
        lesson.kind === 'alu-flags'
          ? 'roms/examples/alu-flags.com'
          : lesson.kind === 'io-out'
            ? 'roms/examples/hello.com'
            : 'roms/examples/factorial.com'
      await api('/api/reset', {
        method: 'POST',
        body: JSON.stringify({})
      })
      await api('/api/load', {
        method: 'POST',
        body: JSON.stringify({ path: romPath })
      })
      await api('/api/reset', {
        method: 'POST',
        body: JSON.stringify({})
      })

      // /api/reset restores PC/SP/registers but deliberately leaves RAM as
      // it was. A lesson must start from the same stack every time, so clear
      // the 32 bytes below SP through the existing raw /api/load endpoint.
      // This does not touch the core or the ROM at 0x0100; the final reset
      // restores PC=0x0100 and SP=0xF000.
      await api('/api/load?addr=0xEFF0', {
        method: 'POST',
        body: new Uint8Array(32)
      })
      await api('/api/reset', {
        method: 'POST',
        body: JSON.stringify({})
      })

      let state = await fetchState()
      if (lesson.kind === 'call-ret') {
        let steps = 0
        while (state.registers.programCounter !== 0x0107 && steps < 20) {
          if (state.halted) {
            throw new Error('la CPU se detuvo antes de llegar a 0x0107')
          }
          const data = await api('/api/step', { method: 'POST' })
          if (data.error) throw new Error(data.error)
          state = data.state
          steps += 1
        }

        if (state.registers.programCounter !== 0x0107) {
          throw new Error(
            `no se llegó a 0x0107 en 20 pasos (PC=0x${hex16(
              state.registers.programCounter
            )})`
          )
        }
      }

      lastState = state
      halted = Boolean(state.halted)
      lesson.nearRet = false
      // In a lesson, keep the program from 0x0100 visible so every step
      // has context. Outside it, start at the PC.
      // hello.com son cinco instrucciones (MVI, OUT, MVI, OUT, HLT). No
      // mostramos la RAM que quedó de la ROM anterior como si fuera parte
      // del programa de la lección.
      const listingCount = lesson.kind === 'io-out' ? 5 : 18
      stateListing = await fetchDisasm(
        lesson.active ? 0x0100 : state.registers.programCounter,
        listingCount
      )
      stateMem = await readMemory(
        (state.registers.stackPointer - 8) & 0xffff,
        24
      )
      // The CALL/RET lesson stops before 0x0107 to ask for a prediction;
      // the ALU and I/O lessons start at 0x0100 and advance one instruction
      // at a time, showing their card on ADD/ADI/DAA and OUT respectively.
      lesson.stage = lesson.kind === 'call-ret' ? 'question' : 'running'
      lesson.answered = false
      lesson.chosen = null
      lesson.correct = null
      hideBanner()
      renderAll()
      // The load button lives below the fold on narrow screens. Bring the
      // header and the question back into view after the reset.
      requestAnimationFrame(() => visualView.scrollTo({ top: 0 }))
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      lesson.stage = 'idle'
      setError(`No se pudo cargar la lección: ${message}`)
      renderAll()
    } finally {
      setBusy(false)
      renderAll()
    }
  }

  async function answerLesson(answer) {
    if (
      busy ||
      halted ||
      error ||
      !lesson.active ||
      lesson.kind !== 'call-ret' ||
      lesson.stage !== 'question' ||
      lesson.answered
    ) {
      return
    }
    lesson.answered = true
    lesson.chosen = answer
    lesson.correct = answer === '0x010A'
    lesson.stage = 'running'
    renderAll()
    await executeVisualStep()
  }

  // ─── View synchronisation ───

  async function syncVisual() {
    pausePlayback(false)
    current = null
    codeKey = ''
    clearError()

    try {
      stateListing = []
      stateMem = null
      const state = await fetchState()
      lastState = state
      halted = Boolean(state.halted)
      if (halted) {
        showBanner(
          'La CPU está detenida (HALT). Reinicia la lección o vuelve al debugger para cargar otra ROM.',
          'info'
        )
      }

      const pc = state.registers.programCounter
      const sp = state.registers.stackPointer
      const [listing, memory] = await Promise.all([
        fetchDisasm(
          lesson.active ? 0x0100 : pc,
          lesson.kind === 'io-out' ? 5 : lesson.active ? 15 : 18
        ),
        readMemory((sp - 8) & 0xffff, 24)
      ])
      stateListing = listing
      stateMem = memory

      if (lesson.active && lesson.kind === 'call-ret') {
        if (lesson.stage === 'question' && pc !== 0x0107) {
          lesson.stage = 'stale'
          showBanner(
            'El estado del CPU cambió mientras estabas en el debugger. Reinicia la lección para volver a 0x0107.',
            'info'
          )
        } else if (lesson.stage === 'running' && (pc < 0x0111 || pc > 0x011a)) {
          lesson.stage = 'stale'
          showBanner(
            'El estado del CPU ya no está en la subrutina de la lección. Reinicia la lección para repetirla.',
            'info'
          )
        } else if (lesson.stage === 'running') {
          lesson.nearRet = pc === 0x011a
        }
      } else if (lesson.active && lesson.kind === 'alu-flags') {
        if (pc < 0x0100 || pc > 0x0113) {
          lesson.stage = 'stale'
          showBanner(
            'El programa ya no está en alu-flags.com. Reinicia la lección para volver a 0x0100.',
            'info'
          )
        }
      } else if (lesson.active && lesson.kind === 'io-out') {
        // hello.com ocupa 0x0100–0x0108; tras HLT el PC queda en 0x0109.
        if (pc < 0x0100 || pc > 0x0109) {
          lesson.stage = 'stale'
          showBanner(
            'El programa ya no está en hello.com. Reinicia la lección para volver a 0x0100.',
            'info'
          )
        }
      }

      renderAll()
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      setError(`No se pudo leer el estado del CPU: ${message}`)
      renderAll()
    }
  }

  async function setView(nextView) {
    if (nextView === view) {
      if (nextView === 'visual') await syncVisual()
      return
    }
    view = nextView
    const isVisual = view === 'visual'

    if (isVisual) {
      pausePlayback(false)
      document.body.classList.add('visual-mode')
      if (mainEl) mainEl.hidden = true
      visualView.hidden = false
      btnViewVisual.classList.add('is-active')
      btnViewVisual.setAttribute('aria-pressed', 'true')
      btnViewDebugger.classList.remove('is-active')
      btnViewDebugger.setAttribute('aria-pressed', 'false')
      await syncVisual()
      visualView.focus({ preventScroll: true })
      visualView.scrollTo({ top: 0 })
    } else {
      pausePlayback(false)
      document.body.classList.remove('visual-mode')
      visualView.hidden = true
      if (mainEl) mainEl.hidden = false
      btnViewDebugger.classList.add('is-active')
      btnViewDebugger.setAttribute('aria-pressed', 'true')
      btnViewVisual.classList.remove('is-active')
      btnViewVisual.setAttribute('aria-pressed', 'false')
      // The debugger is a classic script; refreshUI is a global function.
      // Calling it keeps the shared server state and the old panels honest.
      if (typeof window.refreshUI === 'function') {
        try {
          await window.refreshUI()
        } catch {
          // The debugger reports its own connection errors.
        }
      }
    }
  }

  // ─── Events ───

  btnViewDebugger?.addEventListener('click', () => {
    void setView('debugger')
  })
  btnViewVisual?.addEventListener('click', () => {
    void setView('visual')
  })

  stepBtn.addEventListener('click', () => {
    void stepNext()
  })

  nextPhaseBtn.addEventListener('click', () => {
    nextPhase()
  })

  playBtn.addEventListener('click', () => {
    togglePlay()
  })

  speedSelect.addEventListener('change', () => {
    speed = Number(speedSelect.value) || 1
    if (playing) schedulePlay()
  })

  lessonSelectEl?.addEventListener('change', () => {
    if (busy) return
    pausePlayback(false)
    lesson.kind =
      lessonSelectEl.value === 'alu-flags'
        ? 'alu-flags'
        : lessonSelectEl.value === 'io-out'
          ? 'io-out'
          : 'call-ret'
    // Switching lessons invalidates the loaded program: the old steps and
    // the old card would lie about the new lesson. Force a fresh load.
    lesson.active = false
    lesson.stage = 'idle'
    lesson.answered = false
    lesson.chosen = null
    lesson.correct = null
    lesson.atRet = false
    lesson.nearRet = false
    current = null
    codeKey = ''
    clearError()
    hideBanner()
    renderAll()
  })

  loadLessonBtn.addEventListener('click', () => {
    void loadLesson()
  })

  resetLessonBtn.addEventListener('click', () => {
    if (lesson.active) void loadLesson()
  })

  for (const button of choiceButtons) {
    button.addEventListener('click', () => {
      void answerLesson(button.dataset.answer)
    })
  }

  visualView.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('select,input,textarea,[contenteditable]')
      ) {
        return
      }
      event.preventDefault()
      nextPhase()
      return
    }

    if (event.key === ' ') {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('button,select,input,textarea,a,[contenteditable]')
      ) {
        return
      }
      event.preventDefault()
      nextPhase()
    }
  })

  // ─── Init ───

  // The debugger still owns its global shortcuts (s, r, Escape, Backspace).
  // While the visual view is active they would step a hidden CPU, so capture
  // them here before app.js sees them and keep the two views independent.
  document.addEventListener(
    'keydown',
    (event) => {
      if (view !== 'visual') return
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('input,select,textarea,[contenteditable]')
      ) {
        return
      }
      if (['s', 'S', 'r', 'R', 'Escape', 'Backspace'].includes(event.key)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (event.key === 'Escape') pausePlayback()
      }
    },
    true
  )

  // The debugger is the default view; the visual view is only prepared here.
  view = 'debugger'
  visualView.hidden = true
  if (mainEl) mainEl.hidden = false
})()
