// Runs each e2e/*.e2e.cjs test against the built app. Use `npm run test:e2e`, which builds first;
// add part of a file name to run just that test: `npm run test:e2e -- inside`.
const fs = require('node:fs')
const path = require('node:path')
const { launch, SHOTS } = require('./harness.cjs')

;(async () => {
  const only = process.argv[2]
  const files = fs
    .readdirSync(__dirname)
    .filter((f) => f.endsWith('.e2e.cjs') && (!only || f.includes(only)))
    .sort()
  let failures = 0
  for (const file of files) {
    console.log(`\n${file}`)
    const t = await launch()
    try {
      await require(path.join(__dirname, file))(t)
    } catch (err) {
      t.check(false, `runs to the end (${err instanceof Error ? err.stack : err})`)
    }
    failures += await t.finish()
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
  console.log(`screenshots: ${SHOTS}`)
  process.exit(failures ? 1 : 0)
})()
