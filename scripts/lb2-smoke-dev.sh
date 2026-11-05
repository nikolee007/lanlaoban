#!/bin/bash
# lb-2 真机 HTTP 冒烟：付费门禁在真实 Next 运行时里是否 402、免费路径是否照常 200
export PATH="$HOME/.nvm/versions/node/v22.22.3/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
cd "$HOME/projects/lanlaoban" || exit 1
pkill -f "next dev -p 3311" 2>/dev/null
sleep 1
nohup npx next dev -p 3311 > /tmp/lb2dev.log 2>&1 &
for i in $(seq 1 45); do
  sleep 2
  if grep -q "Ready in" /tmp/lb2dev.log 2>/dev/null; then break; fi
done
echo "=== DEV_LOG"
tail -4 /tmp/lb2dev.log

echo "=== T1_PAID_NO_APPROVAL"
curl -s -o /tmp/p.json -w 'HTTP=%{http_code}\n' --max-time 60 -X POST http://127.0.0.1:3311/api/brand-promotion/tts \
  -H 'Content-Type: application/json' -d '{"text":"付费门禁冒烟","paid":true,"requestedUnits":4,"pilotUnits":1}'
head -c 240 /tmp/p.json; echo

echo "=== T2_FREE_PATH"
curl -s -o /tmp/f.json -w 'HTTP=%{http_code}\n' --max-time 90 -X POST http://127.0.0.1:3311/api/brand-promotion/tts \
  -H 'Content-Type: application/json' -d '{"text":"免费路径冒烟一句话"}'
grep -o '"source":"[a-z-]*"' /tmp/f.json | head -1
wc -c /tmp/f.json

echo "=== T3_EMPTY_TEXT"
curl -s -o /dev/null -w 'HTTP=%{http_code}\n' --max-time 30 -X POST http://127.0.0.1:3311/api/brand-promotion/tts \
  -H 'Content-Type: application/json' -d '{"text":"  "}'

pkill -f "next dev -p 3311" 2>/dev/null
echo "SMOKE_DONE"
