  var best = 3.0e38;
  var at = 0xffffffffu;
  for (var k = lix; k < SYM_THETAS * SYM_OFFSETS; k += 256u) {
    let s = symScores[k];
    if (s < best) {
      best = s;
      at = k;
    }
  }
  bestScore[lix] = best;
  bestIndex[lix] = at;
  var stride = 128u;
  loop {
    if (stride == 0u) { break; }
    workgroupBarrier();
    if (lix < stride) {
      let other = bestScore[lix + stride];
      let otherIndex = bestIndex[lix + stride];
      // Remis rozstrzyga mniejszy indeks: wynik nie zależy od kolejności wątków.
      if (other < bestScore[lix] || (other == bestScore[lix] && otherIndex < bestIndex[lix])) {
        bestScore[lix] = other;
        bestIndex[lix] = otherIndex;
      }
    }
    stride = stride / 2u;
  }
  workgroupBarrier();
  if (lix == 0u) {
    let plane = symCandidate(bestIndex[0], symResult.theta, symResult.offset, symPass.thetaSpan, symPass.offsetSpan);
    symResult.theta = plane.x;
    symResult.offset = plane.y;
    symResult.score = bestScore[0];
  }
