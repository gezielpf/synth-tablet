cmake_minimum_required(VERSION 3.22.1)
project(synthmotor C CXX)

# FluidSynth sem glib (osal cpp11) e sem nenhum driver: o som sai pelo Oboe, no nosso codigo
set(osal cpp11 CACHE STRING "" FORCE)
foreach(opt alsa aufile dbus ipv6 jack ladspa libinstpatch libsndfile midishare opensles oboe network oss
            sdl2 sdl3 pulseaudio pipewire readline openmp systemd native-dls dsound wasapi waveout winmidi
            coreaudio coremidi portaudio profiling coverage ubsan)
  set(enable-${opt} OFF CACHE BOOL "" FORCE)
endforeach()
set(enable-threads ON CACHE BOOL "" FORCE)
set(enable-floats ON CACHE BOOL "" FORCE)     # contas em float: mais rapido no ARM
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
# o gcem ja vem junto (o Android nao deixa o CMake procurar fora do sistema dele)
set(GCEM_INCLUDE_DIR ${CMAKE_CURRENT_SOURCE_DIR}/fluidsynth/gcem/include CACHE PATH "" FORCE)
add_subdirectory(fluidsynth EXCLUDE_FROM_ALL)

find_package(oboe REQUIRED CONFIG)

add_library(synthmotor SHARED motor.cpp)
target_include_directories(synthmotor PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/fluidsynth/include
  ${CMAKE_CURRENT_BINARY_DIR}/fluidsynth/include)
target_link_libraries(synthmotor libfluidsynth oboe::oboe log android)
