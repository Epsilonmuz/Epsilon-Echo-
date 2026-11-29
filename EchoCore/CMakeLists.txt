cmake_minimum_required(VERSION 3.16)
project(EchoCore CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

add_library(EchoCore INTERFACE)
target_include_directories(EchoCore INTERFACE include)

enable_testing()
add_executable(SimulatedRoomTest tests/SimulatedRoomTest.cpp)
target_link_libraries(SimulatedRoomTest PRIVATE EchoCore)
target_compile_options(SimulatedRoomTest PRIVATE -O2 -Wall -Wextra)
add_test(NAME SimulatedRoomTest COMMAND SimulatedRoomTest)

add_executable(echo_replay tools/echo_replay.cpp)
target_link_libraries(echo_replay PRIVATE EchoCore)
target_compile_options(echo_replay PRIVATE -O2 -Wall)

add_executable(HeartEval tests/HeartEval.cpp)
target_link_libraries(HeartEval PRIVATE EchoCore)
target_compile_options(HeartEval PRIVATE -O2)
