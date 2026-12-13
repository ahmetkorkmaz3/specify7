from django.urls import include, path, re_path

from specifyweb.backend.series import views

urlpatterns = [
    # retrieve auto numbered fields
    re_path(r'^series_autonumber_range', views.series_autonumber_range),
    path('next_catalog_number/', views.next_catalog_number),
]
