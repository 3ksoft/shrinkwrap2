import { location } from "@sandblaster/core";

export const SHADER_IO = {
  location0_vec3f: location(0, "vec3f"),
  location1_vec3f: location(1, "vec3f"),
  location3_vec3f: location(3, "vec3f"),
  location4_vec2f: location(4, "vec2f"),
  flat2_vec3u: location(2, "vec3u", { interpolate: "flat" }),
  flat3_vec2u: location(3, "vec2u", { interpolate: "flat" }),
  location0_vec4f: location(0, "vec4f"),
  location0_vec4u: location(0, "vec4u"),
  location1_vec4f: location(1, "vec4f"),
};
