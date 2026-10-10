  // Początki list kubełków we wspólnej tablicy `binTris`: suma prefiksowa liczności w jednej grupie.
  // `binCount` wraca do 0 jako licznik wypełniania dla `binFoil`, który odbudowuje liczności.
  let n = binRes() * binRes() * binRes();
  let chunk = (n + SCAN_GROUP - 1u) / SCAN_GROUP;
  let begin = min(lix * chunk, n);
  let end = min(begin + chunk, n);
  var sum = 0u;
  for (var i = begin; i < end; i++) { sum += atomicLoad(&binCount[i]); }
  scanPartials[lix] = sum;
  workgroupBarrier();
  if (lix == 0u) {
    var running = 0u;
    for (var t = 0u; t < SCAN_GROUP; t++) {
      let s = scanPartials[t];
      scanPartials[t] = running;
      running += s;
    }
  }
  workgroupBarrier();
  var start = scanPartials[lix];
  for (var i = begin; i < end; i++) {
    binStart[i] = start;
    start += atomicExchange(&binCount[i], 0u);
  }
