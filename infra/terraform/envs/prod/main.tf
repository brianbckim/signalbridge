terraform {
  required_version = ">= 1.6.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "image_tag" {
  type = string
}

variable "db_password" {
  type      = string
  sensitive = true
}

variable "dashboard_jwt_secret" {
  type      = string
  sensitive = true
}

variable "api_key_hash_secret" {
  type      = string
  sensitive = true
}

variable "encryption_key_base64" {
  type      = string
  sensitive = true
}

variable "provider_callback_secret" {
  type      = string
  sensitive = true
}

locals {
  name_prefix = "signalbridge-prod"
  services = {
    api                = { repo = "api", command = null, port = 3000, target = "api", desired = 2 }
    dashboard          = { repo = "dashboard", command = null, port = 5173, target = "dashboard", desired = 2 }
    provider-simulator = { repo = "provider-simulator", command = ["pnpm", "--filter", "@signalbridge/provider-simulator", "start"], port = 4000, target = null, desired = 1 }
    worker-outbox      = { repo = "worker", command = ["pnpm", "--filter", "@signalbridge/worker-outbox", "start"], port = null, target = null, desired = 2 }
    worker-delivery    = { repo = "worker", command = ["pnpm", "--filter", "@signalbridge/worker-delivery", "start"], port = null, target = null, desired = 2 }
    worker-webhooks    = { repo = "worker", command = ["pnpm", "--filter", "@signalbridge/worker-webhooks", "start"], port = null, target = null, desired = 2 }
    worker-reaper      = { repo = "worker", command = ["pnpm", "--filter", "@signalbridge/worker-reaper", "start"], port = null, target = null, desired = 1 }
  }
  provider_simulator_dns_name = "provider-simulator.${aws_service_discovery_private_dns_namespace.internal.name}"
}

module "networking" {
  source               = "../../modules/networking"
  name_prefix          = local.name_prefix
  vpc_cidr             = "10.50.0.0/16"
  azs                  = ["${var.region}a", "${var.region}b"]
  public_subnet_cidrs  = ["10.50.0.0/24", "10.50.1.0/24"]
  private_subnet_cidrs = ["10.50.10.0/24", "10.50.11.0/24"]
}

resource "aws_security_group" "tasks_shared" {
  name        = "${local.name_prefix}-tasks-shared"
  description = "Shared ECS task identity for database and Redis ingress"
  vpc_id      = module.networking.vpc_id
}

module "ecr" {
  source       = "../../modules/ecr"
  name_prefix  = local.name_prefix
  repositories = ["api", "worker", "dashboard", "provider-simulator"]
}

module "iam" {
  source      = "../../modules/iam"
  name_prefix = local.name_prefix
}

module "logs" {
  source         = "../../modules/cloudwatch"
  name_prefix    = local.name_prefix
  services       = toset(keys(local.services))
  retention_days = 90
}

module "postgres" {
  source                     = "../../modules/rds-postgres"
  name_prefix                = local.name_prefix
  vpc_id                     = module.networking.vpc_id
  subnet_ids                 = module.networking.private_subnet_ids
  allowed_security_group_ids = [aws_security_group.tasks_shared.id]
  password                   = var.db_password
  instance_class             = "db.t4g.small"
  multi_az                   = true
}

module "redis" {
  source                     = "../../modules/elasticache-redis"
  name_prefix                = local.name_prefix
  vpc_id                     = module.networking.vpc_id
  subnet_ids                 = module.networking.private_subnet_ids
  allowed_security_group_ids = [aws_security_group.tasks_shared.id]
  node_type                  = "cache.t4g.small"
}

module "secrets" {
  source      = "../../modules/secrets"
  name_prefix = local.name_prefix
  secrets = {
    DATABASE_URL             = "postgresql://signalbridge:${var.db_password}@${module.postgres.endpoint}:5432/signalbridge?schema=public"
    REDIS_URL                = "rediss://${module.redis.primary_endpoint}:6379"
    DASHBOARD_JWT_SECRET     = var.dashboard_jwt_secret
    API_KEY_HASH_SECRET      = var.api_key_hash_secret
    ENCRYPTION_KEY_BASE64    = var.encryption_key_base64
    PROVIDER_CALLBACK_SECRET = var.provider_callback_secret
  }
}

module "alb" {
  source      = "../../modules/alb"
  name_prefix = local.name_prefix
  vpc_id      = module.networking.vpc_id
  subnet_ids  = module.networking.public_subnet_ids
  target_groups = {
    api       = { port = 3000, health_path = "/readyz", priority = 10, path_pattern = "/v1/*" }
    dashboard = { port = 5173, health_path = "/", priority = 20, path_pattern = "/*" }
  }
}

resource "aws_ecs_cluster" "this" {
  name = local.name_prefix
}

resource "aws_service_discovery_private_dns_namespace" "internal" {
  name = "${local.name_prefix}.internal"
  vpc  = module.networking.vpc_id
}

resource "aws_service_discovery_service" "provider_simulator" {
  name = "provider-simulator"

  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.internal.id

    dns_records {
      ttl  = 10
      type = "A"
    }

    routing_policy = "MULTIVALUE"
  }

  health_check_custom_config {
    failure_threshold = 1
  }
}

module "service" {
  for_each = local.services
  source   = "../../modules/ecs-service"

  name                          = "${local.name_prefix}-${each.key}"
  cluster_arn                   = aws_ecs_cluster.this.arn
  subnet_ids                    = module.networking.private_subnet_ids
  ingress_security_group_ids    = each.key == "provider-simulator" ? [aws_security_group.tasks_shared.id] : each.value.target == null ? [] : [module.alb.security_group_id]
  additional_security_group_ids = [aws_security_group.tasks_shared.id]
  execution_role_arn            = module.iam.execution_role_arn
  task_role_arn                 = module.iam.task_role_arn
  image                         = "${module.ecr.repository_urls[each.value.repo]}:${var.image_tag}"
  command                       = each.value.command
  container_port                = each.value.port
  target_group_arn              = each.value.target == null ? null : module.alb.target_group_arns[each.value.target]
  desired_count                 = each.value.desired
  log_group_name                = module.logs.log_group_names[each.key]
  environment = {
    API_BASE_URL           = "http://${module.alb.dns_name}"
    DASHBOARD_URL          = "http://${module.alb.dns_name}"
    PROVIDER_SIMULATOR_URL = "http://${local.provider_simulator_dns_name}:4000"
    ALLOW_LOCAL_WEBHOOKS   = "false"
    NODE_ENV               = "production"
  }
  secrets                        = module.secrets.secret_arns
  service_discovery_registry_arn = each.key == "provider-simulator" ? aws_service_discovery_service.provider_simulator.arn : null
}

output "alb_dns_name" {
  value = module.alb.dns_name
}

output "repository_urls" {
  value = module.ecr.repository_urls
}
