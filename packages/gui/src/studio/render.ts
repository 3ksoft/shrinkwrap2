import { columns, count, parts, rows, shader } from "./head";

export async function createStudio(canvas: HTMLCanvasElement) {
  const adapter = await navigator.gpu?.requestAdapter();
  const context = canvas.getContext("webgpu");
  if (!adapter || !context) throw Error("WebGPU jest niedostępne.");
  const device = await adapter.requestDevice();
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "premultiplied" });
  const module = device.createShaderModule({ code: shader });
  const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === "error");
  if (errors.length) throw Error(errors.map(m => m.lineNum + " " + m.message).join("\n"));
  const compute = await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "generate" } });
  const render = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    fragment: { module, entryPoint: "fragment", targets: [{ format }] },
    depthStencil: { format: "depth24plus", depthCompare: "less", depthWriteEnabled: true },
    multisample: { count: 4 },
  });
  const uniform = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const mesh = device.createBuffer({ size: count * 16, usage: GPUBufferUsage.STORAGE });
  const bind = (pipeline: GPUComputePipeline | GPURenderPipeline, binding: number) => device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform } }, { binding, resource: { buffer: mesh } }],
  });
  const buildGroup = bind(compute, 1);
  const drawGroup = bind(render, 2);
  let depth: GPUTexture | undefined;
  let color: GPUTexture | undefined;
  let previous = "";
  const draw = (shape: number[], yaw: number, pitch: number, zoom: number, clay: boolean, hair: boolean) => {
    const ratio = Math.min(2, window.devicePixelRatio);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (!depth || !color || width !== canvas.width || height !== canvas.height) {
      canvas.width = width;
      canvas.height = height;
      color?.destroy();
      depth?.destroy();
      const attachment = (format: GPUTextureFormat) => device.createTexture({
        size: [width, height], usage: GPUTextureUsage.RENDER_ATTACHMENT, sampleCount: 4, format,
      });
      depth = attachment("depth24plus");
      color = attachment(format);
    }
    device.queue.writeBuffer(uniform, 0, new Float32Array([
      ...shape.map(n => n / 100), yaw, pitch, width / height, zoom, Number(clay), Number(hair), 0, 0,
    ]));
    const encoder = device.createCommandEncoder();
    const key = shape.join(",");
    if (key !== previous) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(compute);
      pass.setBindGroup(0, buildGroup);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
      pass.end();
      previous = key;
    }
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: color.createView(), resolveTarget: context.getCurrentTexture().createView(),
        loadOp: "clear", clearValue: [0,0,0,0], storeOp: "discard" }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
    });
    pass.setPipeline(render);
    pass.setBindGroup(0, drawGroup);
    pass.draw(columns * rows * parts * 6);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
  return { draw, destroy: () => device.destroy() };
}
