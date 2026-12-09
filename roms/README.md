# ROMs de diagnóstico

Este directorio aloja binarios usados para validar el emulador. Están **excluidos del repositorio** por motivos de procedencia/licencia: tienes que descargarlos manualmente.

## CPUDIAG.COM (recomendado)

Programa de diagnóstico clásico de Microcosm Associates (1980). Verifica el set de instrucciones del 8080 e imprime `CPU IS OPERATIONAL` si todo está bien.

Coloca el archivo en `roms/CPUDIAG.COM` y ejecuta:

```bash
pnpm run cpudiag
```

Fuentes comunes:
- https://altairclone.com/downloads/cpu_tests/
- Buscar `cpudiag.bin` o `CPUDIAG.COM` (~2 KB, suma MD5 documentada en varios foros retro).

## Otros diagnósticos compatibles

El mismo `CpuDiagComputer` (harness `OUT 0` / `OUT 1` / `IN` = 0) sirve para:

- `8080PRE.COM` — pre-test rápido (1.061 instrucciones).
- `TST8080.COM` — Kelly Smith (651 instrucciones).
- `CPUTEST.COM` — Supersoft DIAGNOSTICS II (33.971.311 instrucciones).
- `8080EXER.COM` — exerciser (2.919.043.197 instrucciones, ~6 min).
- `8080EXM.COM` — Ian Bartholomew, exhaustivo (2.919.050.698 instrucciones, ~6 min).

Para correr un binario suelto:

```bash
pnpm run cpudiag roms/TST8080.COM
```

Para ejecutar la suite completa con recuentos de referencia:

```bash
pnpm run conformance          # rápidos: 8080PRE, TST8080, CPUTEST
pnpm run conformance --long   # añade 8080EXER y 8080EXM
```

Los binarios se pueden descargar de
<https://raw.githubusercontent.com/superzazu/8080/master/cpu_tests/>.
