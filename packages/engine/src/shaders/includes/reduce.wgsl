const REDUCE_SIZE: u32 = 256u;

var<workgroup> scratchA: array<f32, 256>;
var<workgroup> scratchB: array<f32, 256>;

fn reducePair(lix: u32, count: u32) {
    var stride = count / 2u;
    loop {
        if (stride == 0u) { break; }
        workgroupBarrier();
        if (lix < stride) {
            scratchA[lix] += scratchA[lix + stride];
            scratchB[lix] += scratchB[lix + stride];
        }
        stride = stride / 2u;
    }
    workgroupBarrier();
}
