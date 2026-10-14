  // Liczniki obejmują kopie przed kompaktowaniem; bez miejsca w buforach lustra nie ma i folia zgłasza przepełnienie.
  if (gid.x != 0u) { return; }
  if (!mirrorFits()) {
    atomicStore(&meshStats.overflow, 1u);
    return;
  }
  atomicStore(&counts.vertCount, 2u * atomicLoad(&counts.vertCount));
  atomicStore(&counts.edgeCount, 2u * atomicLoad(&counts.edgeCount));
  atomicStore(&counts.triCount, 2u * atomicLoad(&counts.triCount));
