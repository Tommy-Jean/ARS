#!/bin/bash
# Inside ubuntu:26.04. Runs the released ARS under a virtual display with a fake microphone.
# usage: run.sh <case> <mic: silence|speech|noise|none> <seconds> [ENV=VALUE ...]
name=$1; mic=$2; secs=$3; shift 3
for kv in "$@"; do export "$kv"; done
export HOME=/tmp/h-$name XDG_RUNTIME_DIR=/tmp/r-$name; mkdir -p $HOME $XDG_RUNTIME_DIR; chmod 700 $XDG_RUNTIME_DIR
out=/lab/out/$name; mkdir -p $out
pulseaudio --kill 2>/dev/null; sleep 1
pulseaudio -D --exit-idle-time=-1 --disallow-exit 2>$out/pa.txt; sleep 2
if [ "$mic" != none ]; then
  pactl load-module module-null-sink sink_name=fakemic >/dev/null
  pactl load-module module-null-sink sink_name=out >/dev/null
  pactl set-default-sink out; pactl set-default-source fakemic.monitor
  if [ "$mic" = speech ]; then (while true; do paplay -d fakemic /tmp/speech.wav; sleep 1.5; done) & player=$!; fi
  if [ "$mic" = noise ]; then (while true; do paplay -d fakemic /tmp/noise.wav; done) & player=$!; fi
fi
xvfb-run -a -s "-screen 0 1920x1080x24" dbus-run-session -- ars >$out/app.txt 2>&1 &
app=$!
t0=$(date +%s); peak=0
while [ $(( $(date +%s)-t0 )) -lt $secs ]; do
  sleep 5; t=$(( $(date +%s)-t0 ))
  line="$t s"
  for p in $(pgrep -f WebKitWebProcess); do
    r=$(awk '/VmRSS/{print int($2/1024)}' /proc/$p/status 2>/dev/null); c=$(ps -o %cpu= -p $p 2>/dev/null)
    [ -n "$r" ] && line="$line | $p $r MB cpu$c"
    if [ "${r:-0}" -gt $((peak+400)) ]; then peak=$r; cp /proc/$p/smaps $out/smaps-peak.txt 2>/dev/null; echo "$t s $r MB" > $out/peak.txt
      for th in /proc/$p/task/*; do echo "$(awk '{print $14+$15}' $th/stat 2>/dev/null) $(cat $th/comm 2>/dev/null)"; done | sort -rn | head -25 > $out/threads-peak.txt; fi
  done
  echo "$line" >> $out/mem.txt
  if ! pgrep -x ars >/dev/null; then echo "ARS is gone after $t s"; break; fi
done
kill $player $app 2>/dev/null; pkill -x ars; pkill -f WebKit; sleep 2
cat $HOME/ARS-logs/*/log.txt > $out/log.txt 2>/dev/null
echo "--- app output"; tail -12 $out/app.txt; tail -5 $out/pa.txt; echo "--- log tail"; grep -vE "memory  " $out/log.txt | tail -25 | cut -c1-300
echo "===== $name (mic=$mic $*)"; awk 'NR%4==1' $out/mem.txt; echo "peak: $(cat $out/peak.txt)"; cat $out/threads-peak.txt
python3 - $out/smaps-peak.txt <<'P'
import sys,re,collections
d=collections.Counter();big=[];name=None
for l in open(sys.argv[1]):
    m=re.match(r'([0-9a-f]+)-([0-9a-f]+) (\S+) \S+ \S+ \S+\s*(.*)',l)
    if m: name=m.group(4).split('/')[-1] or 'anon';perm=m.group(3);sz=(int(m.group(2),16)-int(m.group(1),16))>>20;continue
    if l.startswith('Rss:'):
        r=int(l.split()[1]);d[(name if not name.startswith('WebKitShared') else 'WebKitShared',perm)]+=r
        if r>100*1024: big.append((r>>10,sz,name,perm))
print('by mapping:',[(k,v>>10) for k,v in d.most_common(8)]);print('big (rssMB,sizeMB):',sorted(big,reverse=True)[:12])
P
grep -E "ears|voice ready|probe|crash|FAILED|\[orb\] mic|ERROR" $out/log.txt | cut -c1-600 | head -25
