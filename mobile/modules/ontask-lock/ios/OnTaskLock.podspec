Pod::Spec.new do |s|
  s.name           = 'OnTaskLock'
  s.version        = '1.0.0'
  s.summary        = 'Locks apps for the length of an OnTask focus block'
  s.author         = 'OnTask'
  s.homepage       = 'https://github.com/AaryanKassam/OnTask'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
