#!/usr/bin/env node
// A stand-in for sonar-scanner in tests: it prints the line the real scanner prints, which carries
// the report task id the crew waits on.
process.stdout.write('INFO: Scanner configuration file: /tmp/sonar-scanner/conf/sonar-scanner.properties\n');
process.stdout.write('INFO: ANALYSIS SUCCESSFUL\n');
process.stdout.write('INFO: More about the report processing at https://sonar.example/api/ce/task?id=TASK-1\n');
