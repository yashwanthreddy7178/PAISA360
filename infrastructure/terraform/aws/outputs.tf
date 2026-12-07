output "ecr_repository_url" {
  description = "Image repository for the API."
  value       = aws_ecr_repository.api.repository_url
}

output "deploy_role_arns" {
  description = "Set each as AWS_DEPLOY_ROLE_ARN in the matching GitHub environment."
  value       = { for name, api in module.api : name => api.deploy_role_arn }
}

output "function_urls" {
  description = "Set each, without the trailing slash, as PAISA360_API_ORIGIN in Vercel."
  value       = { for name, api in module.api : name => api.function_url }
}

output "worker_functions" {
  description = "Scheduled Plaid workers. Each deploy updates and runs the matching worker."
  value       = { for name, api in module.api : name => api.worker_function }
}
