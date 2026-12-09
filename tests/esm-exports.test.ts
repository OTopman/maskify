import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'),
) as {
  name: string;
  exports: Record<string, string | { import?: string; require?: string }>;
};

const esmEntrypoints = Object.entries(pkg.exports)
  .filter(([, target]) => typeof target === 'object' && target !== null && 'import' in target)
  .map(([subpath]) => (subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`));

describe('ESM package exports', () => {
  beforeAll(() => {
    const esmDir = path.join(rootDir, 'dist', 'esm');
    const esmIndex = path.join(esmDir, 'index.js');
    const esmPkg = path.join(esmDir, 'package.json');

    if (!fs.existsSync(esmIndex) || !fs.existsSync(esmPkg)) {
      const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
      execFileSync(
        process.execPath,
        [tscBin, '-p', 'tsconfig.build.json', '--module', 'esnext', '--outDir', 'dist/esm'],
        { cwd: rootDir, stdio: 'pipe' },
      );
      execFileSync(
        process.execPath,
        [path.join(rootDir, 'scripts', 'fix-esm-imports.js'), 'dist/esm'],
        { cwd: rootDir, stdio: 'pipe' },
      );
      fs.writeFileSync(esmPkg, '{"type":"module"}\n', 'utf8');
    }
  }, 30000);

  it('resolves and loads every exported ESM entrypoint without ERR_MODULE_NOT_FOUND', () => {
    const script = `
      const entrypoints = ${JSON.stringify(esmEntrypoints)};
      for (const ep of entrypoints) {
        const mod = await import(ep);
        if (Object.keys(mod).length === 0) {
          throw new Error('Empty exports from ' + ep);
        }
      }
      const { Maskify } = await import(${JSON.stringify(pkg.name)});
      process.stdout.write(Maskify.mask('jane.doe@company.com'));
    `;

    const output = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', script],
      { cwd: rootDir, encoding: 'utf8' },
    );

    expect(output).toBe('j*******@c***.com');
  });
});
