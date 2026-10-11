  // Początki list kubełków celu we wspólnej tablicy `targetBinTris`: suma prefiksowa liczności w jednej grupie, z
  // końcem ostatniej listy na pozycji n. `targetBinCount` wraca do 0 jako licznik wypełniania dla `fillTargetBins`.
  let n = targetBinRes() * targetBinRes() * targetBinRes();
  let chunk = (n + SCAN_GROUP - 1u) / SCAN_GROUP;
  let begin = min(lix * chunk, n);
  let end = min(begin + chunk, n);
  var sum = 0u;
  for (var i = begin; i < end; i++) { sum += atomicLoad(&targetBinCount[i]); }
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
    targetBinStart[i] = start;
    start += atomicExchange(&targetBinCount[i], 0u);
  }
  if (begin < end && end == n) { targetBinStart[n] = start; }
