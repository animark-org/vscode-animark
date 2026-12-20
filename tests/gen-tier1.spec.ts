import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { cleanupFixtures, expectValid, inputFor, makeFixture } from "./gen-fixture";
import { generateClass } from "../src/generators/tier1/class";
import { generateEr } from "../src/generators/tier1/er";
import { generatePackage } from "../src/generators/tier1/package";
import { generateDependency } from "../src/generators/tier1/dependency";
import { generateChord } from "../src/generators/tier1/chord";
import { generateTree } from "../src/generators/tier1/tree";
import { buildGitGraph, generateGitGraph, parseGitLog } from "../src/generators/tier1/gitgraph";
import { generateDeployment } from "../src/generators/tier1/deployment";
import { generateArchitecture } from "../src/generators/tier1/architecture";
import { generatePipeline } from "../src/generators/tier1/pipeline";
import { scanPaths } from "../src/generators/asset-scanner";

afterAll(cleanupFixtures);

describe("class", () => {
  it("parses TS inheritance / implements / members", async () => {
    const input = await inputFor({
      "src/a.ts": `export interface Repo { find(id: string): User }\nexport abstract class Base { protected id: string; abstract run(): void }\nexport class User extends Base implements Repo {\n  private name: string;\n  public find(id: string): User { if (id) { return this } return this }\n  constructor() { super() }\n}`,
    });
    const { dsl } = generateClass(input);
    expect(dsl).toMatch(/Base <\|-- User/);
    expect(dsl).toMatch(/Repo <\|\.\. User/);
    expect(dsl).toMatch(/<<interface>>/);
    expect(dsl).toMatch(/- name: string/);
    expect(dsl).toMatch(/\+ find\(id: string\): User/);
    await expectValid(dsl);
  });

  it("parses Java, Go and Python", async () => {
    const input = await inputFor({
      "A.java": `public class Dog extends Animal implements Pet {\n  private String name;\n  public void bark(int times) { }\n}\ninterface Pet { void play(); }\nclass Animal { protected int age; }`,
      "m.go": `package m\ntype Server struct {\n  Name string\n  port int\n}\ntype Handler interface {\n  Serve(req string) error\n}\nfunc (s *Server) Start(addr string) error { return nil }`,
      "p.py": `class Base:\n    pass\nclass Svc(Base):\n    def __init__(self):\n        self.items = []\n    def run(self, n: int) -> bool:\n        return True\n`,
    });
    const { dsl } = generateClass(input);
    expect(dsl).toMatch(/Animal <\|-- Dog/);
    expect(dsl).toMatch(/Server/);
    expect(dsl).toMatch(/\+ Start\(addr string\)/);
    expect(dsl).toMatch(/Base <\|-- Svc/);
    await expectValid(dsl);
  });

  it("caps the diagram at 20 core classes", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 30; i++) files[`c${i}.ts`] = `export class C${i} ${i > 0 && i < 10 ? "extends C0 " : ""}{ x: number }`;
    const out = generateClass(await inputFor(files));
    expect(out.dsl.match(/^class /gm)).toHaveLength(20);
    expect(out.notes?.[0]).toMatch(/20 most connected of 30/);
    await expectValid(out.dsl);
  });
});

describe("er", () => {
  it("parses Prisma with relations", async () => {
    const { dsl } = generateEr(await inputFor({
      "schema.prisma": `model User {\n  id Int @id\n  email String @unique\n  posts Post[]\n}\nmodel Post {\n  id Int @id\n  title String\n  authorId Int\n  author User @relation(fields: [authorId], references: [id])\n}`,
    }));
    expect(dsl).toMatch(/Int id PK/);
    expect(dsl).toMatch(/Int authorId FK/);
    expect(dsl).toMatch(/User \|\|--o< Post/);
    await expectValid(dsl);
  });

  it("parses SQL DDL with PK / FK (inline and table-level)", async () => {
    const { dsl } = generateEr(await inputFor({
      "db.sql": `CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(255) NOT NULL);\nCREATE TABLE orders (\n id INT,\n user_id INT REFERENCES users(id),\n total DECIMAL(10,2),\n PRIMARY KEY (id)\n);\nCREATE TABLE items (order_id INT, sku TEXT, FOREIGN KEY (order_id) REFERENCES orders(id));`,
    }));
    expect(dsl).toMatch(/users \|\|--o< orders/);
    expect(dsl).toMatch(/orders \|\|--o< items/);
    expect(dsl).toMatch(/INT id PK/);
    await expectValid(dsl);
  });

  it("parses TypeORM entities", async () => {
    const { dsl } = generateEr(await inputFor({
      "e.ts": `@Entity()\nexport class Author {\n  @PrimaryGeneratedColumn()\n  id: number;\n  @Column()\n  name: string;\n}\n@Entity()\nexport class Book {\n  @PrimaryGeneratedColumn()\n  id: number;\n  @ManyToOne(() => Author)\n  author: Author;\n}`,
    }));
    expect(dsl).toMatch(/Author \|\|--o< Book/);
    await expectValid(dsl);
  });
});

describe("package / chord (import graph)", () => {
  const files = {
    "src/ui/view.ts": `import { svc } from "../core/svc";\nexport const v = svc;`,
    "src/core/svc.ts": `import { db } from "../data/db";\nexport const svc = db;`,
    "src/data/db.ts": `import { v } from "../ui/view";\nexport const db = v;`,
    "src/util/x.ts": `export const x = 1;`,
    "src/core/other.ts": `import { x } from "../util/x";\nexport const o = x;`,
  };
  it("package: nests directories and flags the circular dependency", async () => {
    const out = generatePackage(await inputFor(files));
    expect(out.dsl).toMatch(/cycle/);
    expect(out.dsl).toMatch(/cycle \d+ imports \{ style: dashed, critical: true \}/);
    expect(out.dsl).not.toMatch(/stroke|red500|weight:/);
    expect(out.notes?.[0]).toMatch(/circular/);
    await expectValid(out.dsl);
  });

  it("chord: weights cross-module imports and marks cyclic modules critical", async () => {
    const out = generateChord(await inputFor(files, undefined, "demo"));
    expect(out.dsl).toMatch(/critical: true/);
    await expectValid(out.dsl);
  });

  it("chord refuses a selection without cross-module imports", async () => {
    expect(() => generateChord({ ...({} as object), scan: { files: [] } as never, targetName: "x" })).toThrow(/cross-module/);
  });
});

describe("dependency", () => {
  it("parses package.json, go.mod, pom.xml and Cargo.toml", async () => {
    const input = await inputFor({
      "web/package.json": JSON.stringify({ name: "web", dependencies: { react: "^19.0.0" }, devDependencies: { vitest: "^4.0.0" } }),
      "svc/go.mod": `module example.com/svc\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.0\n\tgolang.org/x/text v0.3.0 // indirect\n)\n`,
      "java/pom.xml": `<project><artifactId>app</artifactId><dependencies><dependency><groupId>g</groupId><artifactId>spring-core</artifactId><version>6.0</version></dependency><dependency><artifactId>junit</artifactId><scope>test</scope></dependency></dependencies></project>`,
      "rs/Cargo.toml": `[package]\nname = "rs"\n[dependencies]\nserde = "1.0"\ntokio = { version = "1", features = ["full"] }\n[dev-dependencies]\ncriterion = "0.5"\n`,
    });
    const { dsl } = generateDependency(input);
    for (const n of ["react", "vitest", "gin", "spring", "serde", "tokio", "criterion"]) expect(dsl).toContain(n);
    await expectValid(dsl);
  });
});

describe("tree", () => {
  it("renders the folder hierarchy up to depth 4", async () => {
    const input = await inputFor({ "a/b/c/d/e/deep.ts": "x", "a/readme.md": "# hi", "a/b/index.ts": "x", "a/b/c/index.ts": "x" });
    const { dsl } = generateTree(input);
    expect(dsl).toMatch(/^tree/);
    expect(dsl).not.toMatch(/deep\.ts/);
    expect(dsl.match(/index\.ts/g)).toHaveLength(2);
    await expectValid(dsl);
  });
});

describe("gitGraph", () => {
  it("parses git log lines", () => {
    const c = parseGitLog("abc|def ghi|HEAD -> main, tag: v1|merge x\nzzz||origin/dev|root");
    expect(c[0]).toMatchObject({ hash: "abc", parents: ["def", "ghi"], refs: ["HEAD -> main", "tag: v1"], subject: "merge x" });
  });

  it("rebuilds branches, merges and tags from a real repository", async () => {
    const root = makeFixture({ "a.txt": "1" });
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", ...a], { cwd: root, stdio: "pipe" });
    git("init"); git("add", "."); git("commit", "-m", "init");
    git("tag", "v1.0.0");
    git("checkout", "-b", "feature/x"); execFileSync("sh", ["-c", "echo 2 > b.txt"], { cwd: root }); git("add", "."); git("commit", "-m", "feat x");
    git("checkout", "main"); execFileSync("sh", ["-c", "echo 3 > c.txt"], { cwd: root }); git("add", "."); git("commit", "-m", "main work");
    git("merge", "--no-ff", "feature/x", "-m", "merge feature");
    const scan = await scanPaths([root]);
    expect(scan.inGit).toBe(true);
    const out = await generateGitGraph({ scan, targetName: "repo" });
    expect(out.dsl).toMatch(/branch feature\/x/);
    expect(out.dsl).toMatch(/merge feature\/x id: "merge feature"/);
    expect(out.dsl).toMatch(/tag: "v1.0.0"/);
    await expectValid(out.dsl);
    // 建仓要串行启动十余个子进程, 机器高负载时单次可超过 1s, 全局 10s 上限不够
  }, 60_000);

  it("gives friendly errors for non-git directories and missing git", async () => {
    const scan = await scanPaths([makeFixture({ "a.txt": "1" })]);
    const mk = (msg: string, code?: string) => async () => { throw Object.assign(new Error(msg), { code }); };
    await expect(generateGitGraph({ scan, targetName: "x", runGit: mk("fatal: not a git repository") })).rejects.toThrow(/not inside a Git repository/);
    await expect(generateGitGraph({ scan, targetName: "x", runGit: mk("spawn git ENOENT", "ENOENT") })).rejects.toThrow(/git was not found/);
    await expect(generateGitGraph({ scan, targetName: "x", runGit: mk("Command timed out", "ETIMEDOUT") })).rejects.toThrow(/timed out/);
  });

  it("passes the documented argument list with the selected paths", async () => {
    const scan = await scanPaths([makeFixture({ "a.txt": "1" })]);
    let seen: string[] = [];
    await generateGitGraph({ scan, targetName: "x", runGit: async (args) => { seen = args; return "h1||HEAD -> main|first"; } });
    expect(seen.slice(0, 5)).toEqual(["log", "--all", "--topo-order", "--parents", "--decorate=short"]);
    expect(seen).toContain("--pretty=format:%H|%P|%D|%s");
    expect(seen).toContain("35");
    expect(seen[seen.indexOf("--") + 1]).toBe(scan.selected[0]);
  });

  it("builds a valid graph for a trivial history", async () => {
    await expectValid(buildGitGraph([{ hash: "1", parents: [], refs: ["HEAD -> master"], subject: "only" }], "t"));
  });
});

describe("deployment", () => {
  it("parses docker-compose", async () => {
    const { dsl } = generateDeployment(await inputFor({
      "docker-compose.yml": `services:\n  web:\n    image: nginx\n    ports: ["80:80"]\n    depends_on: [api]\n  api:\n    build: .\n    deploy:\n      replicas: 3\n    depends_on:\n      - db\n  db:\n    image: postgres:16\n`,
    }));
    expect(dsl).toMatch(/shape: database/);
    expect(dsl).toMatch(/x3/);
    expect(dsl).toMatch(/user -> /);
    await expectValid(dsl);
  });

  it("parses Kubernetes Deployment / Service / Ingress and a Dockerfile", async () => {
    const { dsl } = generateDeployment(await inputFor({
      "k8s/app.yaml": `apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: api, namespace: prod }\nspec:\n  replicas: 2\n  template:\n    metadata: { labels: { app: api } }\n    spec:\n      containers:\n        - name: api\n          image: api:1\n          ports: [{ containerPort: 8080 }]\n---\napiVersion: v1\nkind: Service\nmetadata: { name: api-svc, namespace: prod }\nspec:\n  selector: { app: api }\n  ports: [{ port: 80, targetPort: 8080 }]\n---\napiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata: { name: ing, namespace: prod }\nspec:\n  rules:\n    - host: example.com\n      http:\n        paths:\n          - backend: { service: { name: api-svc } }\n`,
      "Dockerfile": `FROM node:20\nEXPOSE 3000\n`,
    }));
    expect(dsl).toMatch(/Ingress example\.com/);
    expect(dsl).toMatch(/x2/);
    await expectValid(dsl);
  });
});

describe("architecture", () => {
  it("parses Terraform into VPC groups with service edges", async () => {
    const { dsl } = generateArchitecture(await inputFor({
      "main.tf": `resource "aws_vpc" "main" { cidr_block = "10.0.0.0/16" }\nresource "aws_subnet" "a" { vpc_id = aws_vpc.main.id }\nresource "aws_lb" "front" { subnets = [aws_subnet.a.id] }\nresource "aws_instance" "app" { subnet_id = aws_subnet.a.id }\nresource "aws_db_instance" "db" { vpc_security_group_ids = [] \n depends_on = [aws_instance.app] }\nresource "aws_s3_bucket" "assets" {}\n`,
    }));
    expect(dsl).toMatch(/group main\(cloud\)/);
    expect(dsl).toMatch(/group a\(server\)\[a\] in main/);
    expect(dsl).toMatch(/service front\(aws-alb\)\[front\] in a/);
    expect(dsl).toMatch(/db:R --> L:app|app:R --> L:db|db:R/);
    await expectValid(dsl);
  });

  it("parses Serverless functions and CDK constructs", async () => {
    const { dsl } = generateArchitecture(await inputFor({
      "serverless.yml": `service: x\nprovider: { name: aws }\nfunctions:\n  hello:\n    handler: h.main\n    events:\n      - http: { path: /, method: get }\n  worker:\n    handler: w.main\n    events:\n      - sqs: { arn: x }\n`,
      "lib/stack.ts": `import * as cdk from "aws-cdk-lib";\nnew s3.Bucket(this, 'Assets');\nnew dynamodb.Table(this, 'Orders', {});\n`,
    }));
    expect(dsl).toMatch(/aws-apigateway/);
    expect(dsl).toMatch(/aws-sqs/);
    expect(dsl).toMatch(/aws-dynamodb/);
    await expectValid(dsl);
  });
});

describe("pipeline", () => {
  it("parses GitHub Actions needs into layered nodes", async () => {
    const { dsl } = generatePipeline(await inputFor({
      ".github/workflows/ci.yml": `name: ci\non: push\njobs:\n  lint: { runs-on: ubuntu }\n  test: { runs-on: ubuntu }\n  build:\n    needs: [lint, test]\n  deploy:\n    needs: build\n`,
    }));
    expect(dsl).toMatch(/node build : build \{ layer: 2 \}/);
    expect(dsl).toMatch(/node deploy : deploy \{ layer: 3 \}/);
    expect(dsl).toMatch(/lint -> build/);
    expect(dsl).toMatch(/test -> build/);
    await expectValid(dsl);
  });

  it("parses GitLab stages and explicit needs", async () => {
    const { dsl } = generatePipeline(await inputFor({
      ".gitlab-ci.yml": `stages: [build, test, deploy]\nbuild_job:\n  stage: build\n  script: [make]\nunit:\n  stage: test\n  script: [t]\nlint:\n  stage: test\n  script: [t]\nrelease:\n  stage: deploy\n  needs: [unit]\n  script: [r]\n`,
    }));
    expect(dsl).toMatch(/build_job -> unit/);
    expect(dsl).toMatch(/build_job -> lint/);
    expect(dsl).toMatch(/unit -> release/);
    await expectValid(dsl);
  });
});
