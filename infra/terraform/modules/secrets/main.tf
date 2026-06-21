variable "name_prefix" {
  type = string
}

variable "secrets" {
  type      = map(string)
  sensitive = true
}

locals {
  secret_names = toset(nonsensitive(keys(var.secrets)))
}

resource "aws_secretsmanager_secret" "this" {
  for_each = local.secret_names

  name = "${var.name_prefix}/${each.value}"
}

resource "aws_secretsmanager_secret_version" "this" {
  for_each = local.secret_names

  secret_id     = aws_secretsmanager_secret.this[each.value].id
  secret_string = var.secrets[each.value]
}

output "secret_arns" {
  value     = { for name, secret in aws_secretsmanager_secret.this : name => secret.arn }
  sensitive = true
}
