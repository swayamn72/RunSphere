Pod::Spec.new do |s|
  s.name           = 'TurfrHealth'
  s.version        = '1.0.0'
  s.summary        = 'Reads running workouts from Apple Health for TURFR'
  s.description    = 'Read only: running workouts, their routes and heart rate (ADR-0020).'
  s.license        = 'UNLICENSED'
  s.author         = 'TURFR'
  s.homepage       = 'https://github.com/expo/expo'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'HealthKit', 'CoreLocation'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
