#!/usr/bin/env bash
# 一键本地冒烟（CI 也用它）：清本地 D1 → 应用迁移 → 起假上游 + wrangler dev → 跑 test/smoke.mjs → 收尾。
# 用法：bash test/run-smoke.sh        口令取 SMOKE_TOKEN，没设就随机生成并写进 .dev.vars（.dev.vars 不进仓库）
set -u
cd "$(dirname "$0")/.."
TOKEN="${SMOKE_TOKEN:-smoke-$(node -e 'console.log(require("crypto").randomBytes(12).toString("hex"))')}"
# 已有 .dev.vars 先挪开，跑完放回（不覆盖你自己的本地口令）
[ -f .dev.vars ] && mv .dev.vars .dev.vars.smoke-bak
printf 'ADMIN_TOKEN=%s\nALLOW_LOCAL_UPSTREAM=1\n' "$TOKEN" > .dev.vars
restore_vars() { rm -f .dev.vars; [ -f .dev.vars.smoke-bak ] && mv .dev.vars.smoke-bak .dev.vars; true; }
rm -rf .wrangler/state
npx wrangler d1 migrations apply zxys-collect --local > /tmp/zxys-migrate.log 2>&1 || { echo "迁移失败"; cat /tmp/zxys-migrate.log; restore_vars; exit 1; }
node test/mock-upstream.mjs > /tmp/zxys-mock.log 2>&1 &
MOCK_PID=$!
npx wrangler dev --local --port 8787 > /tmp/zxys-dev.log 2>&1 &
DEV_PID=$!
cleanup() { kill "$DEV_PID" "$MOCK_PID" 2>/dev/null; pkill -f workerd 2>/dev/null; restore_vars; }
trap cleanup EXIT
for i in $(seq 1 90); do curl -s -o /dev/null http://127.0.0.1:8787/health && break; sleep 1; done
if ! curl -s -o /dev/null http://127.0.0.1:8787/health; then echo "wrangler dev 没起来"; tail -50 /tmp/zxys-dev.log; exit 1; fi
SMOKE_TOKEN="$TOKEN" node test/smoke.mjs
RC=$?
if [ $RC -ne 0 ]; then echo "---- wrangler dev 日志尾 ----"; tail -80 /tmp/zxys-dev.log; fi
exit $RC
