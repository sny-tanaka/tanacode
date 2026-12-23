#!/bin/bash
# 引数: 名前 pid。止まっているアプリの、メインスレッドの呼び出し・窓の一覧・デスクトップの写しをログに出す
echo "##### HANG $1 pid=$2 $(date +%T)"
ps -axo pid,ppid,stat,%cpu,etime,comm | grep -iE 'electron|tanacode|universalaccess|UserNotif|SecurityAgent|WindowServer|CoreServices' | grep -v grep | head -40
sample "$2" 2 -mayDie -file /tmp/s.txt >/dev/null 2>&1
echo "--- メインスレッド"; awk '/Thread_/{n++} n==1' /tmp/s.txt | cut -c1-190 | head -110
cat > /tmp/w.swift <<'S'
import CoreGraphics
let l = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for w in l { print(w["kCGWindowOwnerName"] ?? "", w["kCGWindowLayer"] ?? "", w["kCGWindowOwnerPID"] ?? "", w["kCGWindowBounds"] ?? "") }
S
echo "--- 画面に出ている窓"; swift /tmp/w.swift 2>&1 | tr '\n' ' ' | sed 's/;  */;/g' | cut -c1-4000; echo
screencapture -x /tmp/s.png && sips -s format jpeg -s formatOptions 35 -Z 1000 /tmp/s.png --out /tmp/s.jpg >/dev/null
echo "--- JPEG $1"; base64 -i /tmp/s.jpg | fold -w 1000; echo "--- JPEGEND"
