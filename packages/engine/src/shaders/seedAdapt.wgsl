  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  cellLevel[i] = 0u;
  // Widoczność komórki dualnej: maksimum `targetVisibility` najbliższych trójkątów jej narożników
  // (`nearTri` jest w pasie przy celu); −1 = brak pomiaru.
  var v = -1.0;
  if (all(gid < vec3<u32>(params.res - 1u))) {
    for (var k = 0u; k < 8u; k++) {
      let t = atomicLoad(&nearTri[cellIndex(gid + cornerOffset(k))]);
      if (t != NO_IDX) { v = max(v, targetVisibility[t]); }
    }
  }
  blockVis[i] = v;
