import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("verified sessions need no battle email allowlist; malformed identities are still rejected", () => {
  const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import { isBattleValidationAccount as allowed } from './src/features/battle/access.server.ts';
    delete process.env.BATTLE_VALIDATION_EMAILS;
    delete process.env.APPROVED_EMAIL_EXCEPTIONS;
    delete process.env.BATTLE_ADDITIONAL_EMAILS;
    for(const email of ['student@school.example','new@provider.example','PERSONAL@example.org'])assert.equal(allowed(email),true);
    process.env.BATTLE_VALIDATION_EMAILS='only@example.com';
    assert.equal(allowed('new@provider.example'),true);
    for(const email of ['', 'a@@example.com','a b@example.com','no-domain'])assert.equal(allowed(email),false);
  `], {cwd:process.cwd(),encoding:"utf8"});
  assert.equal(run.status,0,run.stderr);
});
