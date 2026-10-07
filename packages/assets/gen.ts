import path from "path";
import fs from "node:fs"

import { upscale } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/upscale"
import { generate, type GenerateOptions } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/generate"
import { type IdeogramPrompt } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/ideogram.ts"

const tiles = [
    "Top surface is vibrant stylized green grass, sides show cross-section layers of dirt and small stones.",
    "The top diamond face is transparent stylized blue water with gentle waves, sides show turquoise translucent depth with a sandy bed at the bottom.",
    "top diamond face has a packed cobblestone stone path cutting through green grass, sides show layered brown soil.",
    "The top and sides are composed of chiseled grey rock strata and cliff stone with mossy cracks."
];

const planes = [
    "Small single propeller civilian airplane. red-white-blue swirly lollipop symbol on the tail.",
    "A medium sized twin engine propeller airplane.",
    "A small commercial passenger jet airplane.",
    "A large jumbo passenger jet airplane.",
];

const others = [
    "A small civilian helicopter.",
    "A small airport control tower with a glass observation room.",
    "A compact airport terminal building with large windows.",
    "A simple aircraft hangar with large sliding doors.",
    "A small airport fire station.",
    "A small airport maintenance workshop.",
    "A rectangular airport cargo warehouse.",
    "A small aviation fuel station with storage tanks.",
    "A simple airport radar station with a rotating radar dish.",
    "A small airport baggage tractor.",
    "An airport baggage cart with luggage.",
    "An airport fuel tanker truck.",
    "An airport fire truck.",
    "A passenger boarding stair truck.",
    "An airport pushback tractor.",
    "A small airport service van.",
    "An airport shuttle bus.",
    "A simple airport windsock on a tall pole.",
    "A small rotating airport radar antenna.",
    "A runway approach light tower.",
    "A row of runway edge lights.",
    "A rectangular airport direction sign.",
    "A portable aircraft boarding staircase.",
    "A stack of airport cargo containers.",
    "A group of orange traffic cones.",
    "A small luggage cart.",
    "A wooden airport perimeter fence section.",
    "A small red and white lighthouse.",
    "A cylindrical water tower.",
    "A tall radio communication mast.",
    "A small countryside wind turbine.",
    "A simple suspension bridge.",
    "A compact railway station.",
    "A small industrial factory with two chimneys.",
    "A rural farmhouse with a red roof.",
    "A small roadside gas station.",
    "A simple football stadium.",
    "A colorful hot air balloon.",
    "A small advertising blimp.",
    "A weather balloon with a hanging instrument box.",
    "A group of colorful party balloons.",
    "A paper airplane.",
    "A small delivery drone with four rotors.",
    "A flying kite with a long ribbon tail.",
    "A flock of simple stylized birds.",
];

const ASSETS_PATH = `/home/kr/Projects/sandblaster-3d/assets/ideogram`;
const MODELS_PATH = `/home/kr/Projects/sandblaster-3d/assets/models`;
var seed = 7;


var prompt = `
orthographic view at an angle. Detailed 3d render. 
Soft uniform lighting.
Flat single color background with no shadows.
`


const makeImage = async (imagePath: string, desc: string, width: number = 1024, height: number = 1024) => {
    const generate_config: GenerateOptions = {
        model: "krea2-raw",
        prompt: prompt.replace("OBJECT", desc),
        width: width,
        height: height,
        seed,
        output: imagePath,
        maxVram: 9
    }
    console.log("STARTING GENERATION");
    var timer = Date.now();
    const result = await generate(generate_config);
    // console.log(JSON.stringify(result, null, 2));
    var elapsed = Math.round((Date.now() - timer) / 1000)
    console.log(`Completed in ${elapsed}s`)
}

const make = async (filename: string, items: string[], model:boolean = true) => {
    
    for (const [n, item] of items.entries()) {
        const imagePath = path.join(ASSETS_PATH, seed + "_" + filename + "_") + n + ".png"
        const modelPath = path.join(MODELS_PATH, seed + "_" + filename) + n + ".glb"
        console.log(`Processing ${filename} image ${n} of ${items.length}...`);
        if (fs.existsSync(imagePath)) {
            console.log(`file ${imagePath} exists, skipping generation`);
        }
        else {
            await makeImage(imagePath, item)
        }

        if(model) {
            if(fs.existsSync(modelPath)) {
                console.log(`file ${modelPath} exists, skipping generation`)
            }
            else {
                console.log("Building model");
                await makeModel(imagePath, modelPath)
            }
        }
    };
}


const makeModel = async (imagePath: string, modelPath:string)  => {
    const argv = [
        "/home/kr/Projects/laboratorium/trellis.cpp/result/bin/trellis-cli",
        "-m",
        "/home/kr/Models/trellis2/",
        "--bg-removal",
        "birefnet",
        "--res",
        "512",
        "-s",
        "6",
        "-i",
        imagePath, 
        '-o',
        modelPath
    ]
    console.log(argv.join(" "));
    const proc = Bun.spawnSync(argv);
    console.log(proc.stdout.toString());   
}

// var prompt = `

// [OBJECT]

// Sheet 2x2 grid layout of: 

// top-left is a 3/4 perspective 3d view from high front-side angle; 
// top-right is front orthographic view; 
// bottom-left is left side orthographic profile view; 
// bottom-right is rear orthographic view. 

// High quality 3D Render.
// Solid neutral studio background, uniform lighting.`


// var prompt = `

// [OBJECT]

// A single isolated 3D isometric tile block, video game asset, true orthographic isometric projection (30-degree angles). 
// Stylized 3D render, Blender Cycles style, clean beveled edges, soft studio lighting from top-left. 
// Perfectly centered on a solid uniform dark grey background (#1E1E24), no background clutter
// `


// // await make(`st_planes4`, planes, false);
// await make(`tiles`, tiles, true);



// // prompt = `orthographic left side view. 
// // Detailed 3D render. Soft uniform lighting.
// // Flat single color background with no shadows.
// // `

// // await make(`side_planes2`, planes);



await makeModel("/home/kr/Pictures/Generated/2026-06-26T11-53-14-287Z-wai-anima-149843559-378f6052.png", "/home/kr/Pictures/Generated/2222.glb")