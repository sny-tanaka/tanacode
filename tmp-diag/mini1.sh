#!/bin/bash
# アイコンを配るサービスの様子と、AppKit だけのダイアログ
ps -axo pid,etime,%cpu,comm | grep -i iconserv | grep -v grep
swiftc -o /tmp/alert tmp-diag/alert.swift 2>&1 | tail -3
/tmp/alert & a=$!
sleep 15
if kill -0 $a 2>/dev/null; then tmp-diag/hang.sh alert $a; kill $a; fi
echo "--- クラッシュの記録"; ls -t ~/Library/Logs/DiagnosticReports /Library/Logs/DiagnosticReports 2>/dev/null | head -20
f=$(ls -t ~/Library/Logs/DiagnosticReports/iconserv* /Library/Logs/DiagnosticReports/iconserv* 2>/dev/null | head -1)
[ -n "$f" ] && head -c 6000 "$f"
