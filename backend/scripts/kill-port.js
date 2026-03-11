#!/usr/bin/env node
/**
 * Kills process(es) using port 3000 before starting dev server.
 */
const { execSync } = require('child_process');
const port = process.env.PORT || 3000;

try {
  if (process.platform === 'win32') {
    execSync(`for /f "tokens=5" %a in ('netstat -aon ^| findstr :${port}') do taskkill /F /PID %a`, {
      stdio: 'ignore',
    });
  } else {
    execSync(`lsof -ti:${port} | xargs kill -9 2>/dev/null || true`, { stdio: 'ignore' });
  }
} catch {
  // Port may not be in use
}
