// Test helper: readPrivate(argv path). Exit 0 = read, 1 = refused (message on stderr).
import { readPrivate } from "../../src/safefs";

try {
  readPrivate(process.argv[2]);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
