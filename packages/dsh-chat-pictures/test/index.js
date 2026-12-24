/**
 * In-process test entry. Some application sandboxes reject the child-process
 * spawn that `node --test file...` uses even though the tests themselves are
 * pure/in-process; importing the suites directly avoids that unrelated spawn.
 */
import './config-intent.test.js'
import './http.test.js'
import './search.test.js'
import './generate.test.js'
import './tool.test.js'
import './client-contract.test.js'
