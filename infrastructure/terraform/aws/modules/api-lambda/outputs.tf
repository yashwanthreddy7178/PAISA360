output "deploy_role_arn" {
  description = "Role for this environment's GitHub deploy job."
  value       = aws_iam_role.deploy.arn
}

output "function_url" {
  description = "HTTPS endpoint, or null until the function exists."
  value       = local.create ? aws_lambda_function_url.api[0].function_url : null
}

output "worker_function" {
  description = "Scheduled Plaid worker, or null until the function exists or when it's turned off."
  value       = local.create_worker ? aws_lambda_function.worker[0].function_name : null
}
