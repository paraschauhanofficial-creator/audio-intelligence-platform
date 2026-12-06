# NOKASHI Link — master-bus plugin for Mix Doctor Live
#
#   cmake -B build -DNOKASHI_SITE_URL=https://your-nokashi-site -DAAX_SDK_PATH="C:/SDKs/aax-sdk"
#   cmake --build build --config Release
#
# See README.md for the full Windows / macOS steps (WebView2, AAX signing).

cmake_minimum_required(VERSION 3.22)
project(NOKASHI_LINK VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(APPLE)
  set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "")
  set(CMAKE_OSX_DEPLOYMENT_TARGET "10.15" CACHE STRING "")
endif()

include(FetchContent)
FetchContent_Declare(JUCE
  GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
  GIT_TAG 8.0.15
  GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(JUCE)

set(NOKASHI_SITE_URL "https://audio-intelligence-platform.vercel.app" CACHE STRING "Address of the NOKASHI site the plugin window opens (can be changed inside the plugin)")
option(NK_CLAP "Also build the CLAP format (Bitwig, REAPER, FL Studio 2024+, Studio One 7)" OFF)
set(AAX_SDK_PATH "" CACHE PATH "Folder of the Avid AAX SDK (download it from your Avid developer account)")

set(NK_FORMATS VST3)
if(APPLE)
  list(APPEND NK_FORMATS AU)
endif()
if(AAX_SDK_PATH)
  juce_set_aax_sdk_path("${AAX_SDK_PATH}")
  list(APPEND NK_FORMATS AAX)
endif()

juce_add_plugin(NokashiLink
  COMPANY_NAME "NOKASHI STUDIOS"
  COMPANY_WEBSITE "${NOKASHI_SITE_URL}"
  BUNDLE_ID "studio.nokashi.link"
  PLUGIN_MANUFACTURER_CODE Nksh
  PLUGIN_CODE NkLk
  PRODUCT_NAME "NOKASHI Link"
  DESCRIPTION "Sends your master to Mix Doctor Live"
  FORMATS ${NK_FORMATS}
  IS_SYNTH FALSE
  NEEDS_MIDI_INPUT FALSE
  NEEDS_MIDI_OUTPUT FALSE
  IS_MIDI_EFFECT FALSE
  EDITOR_WANTS_KEYBOARD_FOCUS TRUE
  COPY_PLUGIN_AFTER_BUILD FALSE
  NEEDS_WEBVIEW2 TRUE
  AU_SANDBOX_SAFE TRUE
  VST3_CATEGORIES Fx Analyzer
  AU_MAIN_TYPE kAudioUnitType_Effect
  AAX_CATEGORY AAX_ePlugInCategory_SoundField)

target_sources(NokashiLink PRIVATE
  Source/LinkProcessor.cpp
  Source/LinkEditor.cpp
  Source/LinkServer.cpp
  Source/HostWindow.cpp)
if(APPLE)
  target_sources(NokashiLink PRIVATE Source/HostWindowMac.mm)
endif()

target_compile_definitions(NokashiLink PUBLIC
  JUCE_WEB_BROWSER=1
  JUCE_USE_CURL=0
  JUCE_VST3_CAN_REPLACE_VST2=0
  JUCE_DISPLAY_SPLASH_SCREEN=0
  JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1
  NOKASHI_SITE_URL="${NOKASHI_SITE_URL}"
  NOKASHI_VERSION="${PROJECT_VERSION}")

target_link_libraries(NokashiLink
  PRIVATE
    juce::juce_audio_utils
    juce::juce_gui_extra
  PUBLIC
    juce::juce_recommended_config_flags
    juce::juce_recommended_lto_flags
    juce::juce_recommended_warning_flags)

# CLAP (free-audio/clap-juce-extensions): the same plugin in one more format
if(NK_CLAP)
  FetchContent_Declare(clap-juce-extensions
    GIT_REPOSITORY https://github.com/free-audio/clap-juce-extensions.git
    GIT_TAG main
    GIT_SHALLOW TRUE)
  FetchContent_MakeAvailable(clap-juce-extensions)
  clap_juce_extensions_plugin(TARGET NokashiLink
    CLAP_ID "studio.nokashi.link"
    CLAP_FEATURES audio-effect analyzer stereo surround)
endif()

# NOKASHI EQ, Comp, Space and Echo — the DAW's effects as free plugins (same formats and version)
option(NK_FX "Also build NOKASHI EQ, Comp, Space and Echo" ON)
if(NK_FX)
  add_subdirectory(fx)
endif()

if(UNIX AND NOT APPLE)
  # Linux build (used to compile-check the code): the web view needs GTK + WebKit
  target_link_libraries(NokashiLink PRIVATE juce::pkgconfig_JUCE_BROWSER_LINUX_DEPS)
endif()
