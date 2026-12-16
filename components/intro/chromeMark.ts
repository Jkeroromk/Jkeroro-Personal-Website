// JKERORO, drawn on an 88-unit cap height. Shared geometry keeps the two
// halves of the word aligned when the entrance opens along the horizontal cut.
const j = 'M19 0H101V54Q101 88 66 88H34Q0 88 0 56V50H20V55Q20 70 36 70H64Q81 70 81 53V18H1Z'
const k = 'M0 0H20V35H37L76 0H104L56 43L106 88H77L37 53H20V88H0Z'
const e = 'M0 0H98L80 18H0Z M0 35H84V52H20V70H98V88H0Z'
const r = 'M0 0H74Q107 0 107 30Q107 54 83 59L112 88H85L58 61H20V88H0Z M20 18V43H72Q87 43 87 30Q87 18 72 18Z'
const o = 'M39 0H77Q116 0 116 39V49Q116 88 77 88H39Q0 88 0 49V39Q0 0 39 0Z M40 18Q20 18 20 39V49Q20 70 40 70H76Q96 70 96 49V39Q96 18 76 18Z'

export const letters = [
  { x: 0, path: j }, { x: 126, path: k }, { x: 251, path: e },
  { x: 371, path: r }, { x: 498, path: o }, { x: 637, path: r },
  { x: 764, path: o },
]
