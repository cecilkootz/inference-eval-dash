{{/*
Expand the chart name.
*/}}
{{- define "llama-benchy-ui.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "llama-benchy-ui.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/*
Chart label.
*/}}
{{- define "llama-benchy-ui.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Common labels.
*/}}
{{- define "llama-benchy-ui.labels" -}}
helm.sh/chart: {{ include "llama-benchy-ui.chart" . }}
app.kubernetes.io/name: {{ include "llama-benchy-ui.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/*
Selector labels for a component.
*/}}
{{- define "llama-benchy-ui.selectorLabels" -}}
app.kubernetes.io/name: {{ include "llama-benchy-ui.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "llama-benchy-ui.backendName" -}}
{{- printf "%s-backend" (include "llama-benchy-ui.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "llama-benchy-ui.frontendName" -}}
{{- printf "%s-frontend" (include "llama-benchy-ui.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "llama-benchy-ui.configName" -}}
{{- printf "%s-config" (include "llama-benchy-ui.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "llama-benchy-ui.nginxConfigName" -}}
{{- printf "%s-nginx" (include "llama-benchy-ui.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "llama-benchy-ui.secretName" -}}
{{- printf "%s-ai" (include "llama-benchy-ui.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "llama-benchy-ui.pvcName" -}}
{{- if .Values.persistence.existingClaim -}}
{{- .Values.persistence.existingClaim -}}
{{- else -}}
{{- printf "%s-data" (include "llama-benchy-ui.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "llama-benchy-ui.gatewayName" -}}
{{- if .Values.gateway.name -}}
{{- .Values.gateway.name -}}
{{- else -}}
{{- printf "%s-gateway" (include "llama-benchy-ui.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
