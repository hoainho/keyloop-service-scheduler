Set Shell bash
Set Width 1440
Set Height 780
Set FontSize 20
Set TypingSpeed 25ms
Set WaitTimeout 20s
Hide
Type 'cd "$KEYLOOP_PROJECT_ROOT" && export PS1="$ " && clear'
Enter
Sleep 500ms
Show
Type "node scripts/demo-lifecycle.mjs idempotency"
Enter
Wait+Screen /Same key, same receipt/
Sleep 4s
