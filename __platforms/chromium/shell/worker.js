exports.workerRegistration = function(workers) {
  return Buffer.from(workers.map(path => "import './" + path + "';\n").join(''))
}
