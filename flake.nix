{
  description = "Dev shell for shrinkwrap (XPBD 3D, WebGPU) (Headless WebGPU on NixOS with NVIDIA)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
  };

  outputs = { self, nixpkgs, ... }@inputs:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };

      # Zbiór bibliotek wymaganych przez wgpu / Dawn / Vulkan i natywne rozszerzenia
      gpuLibs = with pkgs; [
        vulkan-loader
        stdenv.cc.cc.lib  # Czyste dostarczenie libstdc++.so.6 (zastępuje pętlę find)
        brotli           # Cottontail (Electrobun) ładuje libbrotlidec/libbrotlienc.
        libffi           # Cottontail ładuje libffi.so.8.
        gtk3             # Natywny wrapper Electrobun na Linuxie.
        webkitgtk_4_1    # libwebkit2gtk/libjavascriptcoregtk wymagane przez wrapper.
        libsoup_3
        libayatana-appindicator
        librsvg
        gdk-pixbuf
        libxkbcommon
        wayland
        libX11
        libXcursor
        libXrandr
        libXi
      ];
    in {
      devShells.${system}.default = pkgs.mkShell {
        buildInputs = with pkgs; [
          nodejs
          deno
          bun
          gcc
          vulkan-loader
          vulkan-tools
        ];

        shellHook = ''
          # 1. Podłączenie bibliotek Nix, sterowników NVIDIA z NixOS oraz vulkan-loader
          export LD_LIBRARY_PATH="/run/opengl-driver/lib:${pkgs.lib.makeLibraryPath gpuLibs}:$LD_LIBRARY_PATH"

          # 2. Wskazanie loaderowi Vulkan pliku ICD sterownika NVIDIA na NixOS
          if [ -f "/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json" ]; then
            export VK_DRIVER_FILES="/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json"
            export VK_ICD_FILENAMES="/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json"
          fi

          echo "================================================="
          echo " WebGPU Headless NixOS DevShell ready!"
          echo " Driver NVIDIA (NixOS): /run/opengl-driver/lib"
          echo "================================================="
        '';
      };
    };
}
