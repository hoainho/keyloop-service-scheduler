Set Shell bash
Set Width 1280
Set Height 740
Set FontSize 21
Set TypingSpeed 35ms
Set WaitTimeout 15s
Hide
Type 'cd "$KEYLOOP_PROJECT_ROOT" && export PS1="$ " && clear'
Enter
Sleep 500ms
Show
Type "# Ten vehicles request one service appointment at the same time."
Enter
Type "node scripts/demo-booking-race.mjs"
Enter
Wait+Screen /409 slot_unavailable: 9/
Sleep 4s
