#!/usr/bin/env node
'use strict';
const { execSync } = require('child_process');
const port = process.env.PORT || process.argv[2] || '3000';
try {
  const pids = execSync(`lsof -ti :${port}`, { encoding: 'utf8' }).trim();
  if (pids) {
    pids.split('\n').forEach((pid) => {
      try {
        process.kill(Number(pid), 'SIGKILL');
        console.log(`Killed process ${pid} on port ${port}`);
      } catch (_) {}
    });
  }
} catch (_) {
  // lsof exits 1 when no process found
}
