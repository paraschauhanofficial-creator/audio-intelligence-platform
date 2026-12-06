# NOKASHI FX — the DAW's own EQ, compressor, reverb and delay as plugins (free).
# Built from the parent CMakeLists (plugins/nokashi-link) so they share JUCE, formats and version:
#   NOKASHI EQ · NOKASHI Comp · NOKASHI Space (reverb) · NOKASHI Echo (delay)
# One processor/editor source; NK_FX_KIND picks the plugin.

function(nk_add_fx target product code kind id vst3cat aaxcat clapfeat)
  juce_add_plugin(${target}
    COMPANY_NAME "NOKASHI STUDIOS"
    COMPANY_WEBSITE "${NOKASHI_SITE_URL}"
    BUNDLE_ID "studio.nokashi.${id}"
    PLUGIN_MANUFACTURER_CODE Nksh
    PLUGIN_CODE ${code}
    PRODUCT_NAME "${product}"
    DESCRIPTION "${product} by NOKASHI STUDIOS"
    VERSION ${PROJECT_VERSION}
    FORMATS ${NK_FORMATS}
    IS_SYNTH FALSE
    NEEDS_MIDI_INPUT FALSE
    NEEDS_MIDI_OUTPUT FALSE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS FALSE
    COPY_PLUGIN_AFTER_BUILD FALSE
    AU_SANDBOX_SAFE TRUE
    VST3_CATEGORIES Fx ${vst3cat}
    AU_MAIN_TYPE kAudioUnitType_Effect
    AAX_CATEGORY ${aaxcat})
  target_sources(${target} PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/Source/FxProcessor.cpp
    ${CMAKE_CURRENT_SOURCE_DIR}/Source/FxEditor.cpp)
  target_compile_definitions(${target} PUBLIC
    NK_FX_KIND=${kind}
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    JUCE_DISPLAY_SPLASH_SCREEN=0)
  target_link_libraries(${target}
    PRIVATE
      juce::juce_audio_utils
      juce::juce_dsp
    PUBLIC
      juce::juce_recommended_config_flags
      juce::juce_recommended_lto_flags
      juce::juce_recommended_warning_flags)
  if(NK_CLAP)
    clap_juce_extensions_plugin(TARGET ${target}
      CLAP_ID "studio.nokashi.${id}"
      CLAP_FEATURES audio-effect ${clapfeat} stereo mono)
  endif()
endfunction()

nk_add_fx(NokashiEQ    "NOKASHI EQ"    NkEq 1 eq    EQ       AAX_ePlugInCategory_EQ       equalizer)
nk_add_fx(NokashiComp  "NOKASHI Comp"  NkCp 2 comp  Dynamics AAX_ePlugInCategory_Dynamics compressor)
nk_add_fx(NokashiSpace "NOKASHI Space" NkSp 3 space Reverb   AAX_ePlugInCategory_Reverb   reverb)
nk_add_fx(NokashiEcho  "NOKASHI Echo"  NkEc 4 echo  Delay    AAX_ePlugInCategory_Delay    delay)

