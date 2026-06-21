variable "name_prefix" {
  type = string
}

variable "services" {
  type = set(string)
}

variable "retention_days" {
  type    = number
  default = 30
}

resource "aws_cloudwatch_log_group" "service" {
  for_each = var.services

  name              = "/ecs/${var.name_prefix}/${each.key}"
  retention_in_days = var.retention_days
}

output "log_group_names" {
  value = { for name, group in aws_cloudwatch_log_group.service : name => group.name }
}
