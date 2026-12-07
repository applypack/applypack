/*
 * A technology as people write it (pure). The classifier's `tech_match` tags
 * are lowercase ("typescript", "node", "aws"); a chip or a bar says
 * TypeScript, Node.js, AWS. A tag this table has never heard of keeps its
 * letters and takes a capital, which is right more often than not.
 */
const LABELS: Readonly<Record<string, string>> = {
  '.net': '.NET',
  ai: 'AI',
  angular: 'Angular',
  api: 'API',
  aws: 'AWS',
  azure: 'Azure',
  bdd: 'BDD',
  bigquery: 'BigQuery',
  'c#': 'C#',
  'c++': 'C++',
  cd: 'CD',
  ci: 'CI',
  'ci/cd': 'CI/CD',
  circleci: 'CircleCI',
  claude: 'Claude',
  cli: 'CLI',
  cloudformation: 'CloudFormation',
  cloudwatch: 'CloudWatch',
  cqrs: 'CQRS',
  crud: 'CRUD',
  css: 'CSS',
  css3: 'CSS3',
  ddd: 'DDD',
  devops: 'DevOps',
  django: 'Django',
  docker: 'Docker',
  dynamodb: 'DynamoDB',
  ec2: 'EC2',
  ecs: 'ECS',
  eda: 'EDA',
  eks: 'EKS',
  elasticsearch: 'Elasticsearch',
  elixir: 'Elixir',
  etl: 'ETL',
  express: 'Express',
  fastapi: 'FastAPI',
  flutter: 'Flutter',
  gcp: 'GCP',
  git: 'Git',
  github: 'GitHub',
  'github actions': 'GitHub Actions',
  gitlab: 'GitLab',
  'gitlab ci': 'GitLab CI',
  go: 'Go',
  golang: 'Go',
  'google cloud': 'Google Cloud',
  graphql: 'GraphQL',
  grpc: 'gRPC',
  hmvc: 'HMVC',
  html: 'HTML',
  html5: 'HTML5',
  http: 'HTTP',
  iam: 'IAM',
  ios: 'iOS',
  java: 'Java',
  javascript: 'JavaScript',
  jquery: 'jQuery',
  js: 'JavaScript',
  json: 'JSON',
  jwt: 'JWT',
  k8s: 'Kubernetes',
  kafka: 'Kafka',
  kotlin: 'Kotlin',
  kubernetes: 'Kubernetes',
  lamp: 'LAMP',
  laravel: 'Laravel',
  lemp: 'LEMP',
  linux: 'Linux',
  llm: 'LLM',
  macos: 'macOS',
  mariadb: 'MariaDB',
  ml: 'ML',
  mongodb: 'MongoDB',
  mssql: 'MSSQL',
  mvc: 'MVC',
  mvp: 'MVP',
  mvvm: 'MVVM',
  mysql: 'MySQL',
  nestjs: 'NestJS',
  'next.js': 'Next.js',
  nextjs: 'Next.js',
  nlp: 'NLP',
  node: 'Node.js',
  'node.js': 'Node.js',
  nodejs: 'Node.js',
  nosql: 'NoSQL',
  nuxt: 'Nuxt',
  oauth: 'OAuth',
  oop: 'OOP',
  openai: 'OpenAI',
  orm: 'ORM',
  php: 'PHP',
  phpunit: 'PHPUnit',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  pwa: 'PWA',
  python: 'Python',
  pytorch: 'PyTorch',
  qa: 'QA',
  rabbitmq: 'RabbitMQ',
  rag: 'RAG',
  rails: 'Rails',
  rds: 'RDS',
  react: 'React',
  'react native': 'React Native',
  redis: 'Redis',
  rest: 'REST',
  ruby: 'Ruby',
  'ruby on rails': 'Ruby on Rails',
  rust: 'Rust',
  s3: 'S3',
  saas: 'SaaS',
  scala: 'Scala',
  scss: 'SCSS',
  sdk: 'SDK',
  sns: 'SNS',
  soa: 'SOA',
  solid: 'SOLID',
  spa: 'SPA',
  'spring boot': 'Spring Boot',
  sql: 'SQL',
  sqlite: 'SQLite',
  sqs: 'SQS',
  sre: 'SRE',
  ssr: 'SSR',
  svelte: 'Svelte',
  swift: 'Swift',
  symfony: 'Symfony',
  tailwind: 'Tailwind',
  tdd: 'TDD',
  tensorflow: 'TensorFlow',
  terraform: 'Terraform',
  'travis ci': 'Travis CI',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  ui: 'UI',
  ux: 'UX',
  vue: 'Vue.js',
  'vue.js': 'Vue.js',
  wordpress: 'WordPress',
  xml: 'XML',
  yaml: 'YAML',
};

export function techLabel(tag: string): string {
  const key = tag.trim().toLowerCase();
  const known = spelled(key) ?? spelled(key.replace(/-/g, ' '));
  if (known) return known;
  // A tag that already carries a capital was written by someone who knew how.
  if (tag.trim() !== key) return tag.trim();
  // "github-actions", "aws-lambda": a name this table spells, then the rest of
  // the product's name. "full-stack" opens with no such name and stays a word.
  const [head = '', ...rest] = key.split(/[-\s]+/);
  // The rest is spelled by the table where it knows the word: "tailwind css" is Tailwind CSS, never "Tailwind Css" (#727).
  if (rest.length > 0 && spelled(head)?.toLowerCase() === head) return [spelled(head), ...rest.map((word) => spelled(word) ?? capital(word))].join(' ');
  return capital(key);
}

/** The table's own rows only: a tag called "constructor" is a word, not Object's. */
const spelled = (key: string): string | undefined => (Object.hasOwn(LABELS, key) ? LABELS[key] : undefined);

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** A posting's tags as a row shows them: "go" and "golang" are one Go, never "Go · Go" (#572). */
export function techLabels(tags: readonly string[]): string[] {
  return [...new Set(tags.filter((tag) => tag.trim().length > 0).map(techLabel))];
}

/**
 * The one key a technology is counted and filtered by: "node", "nodejs" and
 * "node.js" are the same bar on the Overview, not three with the count split.
 */
export function techKey(tag: string): string {
  return techLabel(tag).toLowerCase();
}
